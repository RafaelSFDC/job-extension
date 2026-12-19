import {
  DEFAULT_APP_STATE,
  DEFAULT_MODEL,
  PROFILE_KEYS,
  type AppStorageState,
  type CandidateProfile,
  type SiteHistoryEntry,
  type StructuredProfile,
  type StructuredProfileKey,
} from "./types";

const APP_STATE_KEY = "appState";
const LEGACY_KEYS = [
  "apiKey",
  "model",
  "customPrompt",
  "resume",
  "personalInfo",
  APP_STATE_KEY,
];

function cloneDefaultState(): AppStorageState {
  return JSON.parse(JSON.stringify(DEFAULT_APP_STATE)) as AppStorageState;
}

function normalizeStructuredProfile(value?: Partial<StructuredProfile>) {
  return {
    ...DEFAULT_APP_STATE.profile.structuredProfile,
    ...(value ?? {}),
  };
}

function normalizeHistory(value: unknown): SiteHistoryEntry[] {
  if (!Array.isArray(value)) return [];

  return value
    .filter((entry): entry is Partial<SiteHistoryEntry> => Boolean(entry))
    .map((entry) => ({
      key: typeof entry.key === "string" ? entry.key : "",
      domain: typeof entry.domain === "string" ? entry.domain : "",
      ats: typeof entry.ats === "string" ? entry.ats : "generic",
      lastRunAt: typeof entry.lastRunAt === "string" ? entry.lastRunAt : "",
      totalFieldsDetected:
        typeof entry.totalFieldsDetected === "number" ? entry.totalFieldsDetected : 0,
      totalSuggestions:
        typeof entry.totalSuggestions === "number" ? entry.totalSuggestions : 0,
      totalApplied: typeof entry.totalApplied === "number" ? entry.totalApplied : 0,
      failedFieldLabels: Array.isArray(entry.failedFieldLabels)
        ? entry.failedFieldLabels.filter((id): id is string => typeof id === "string")
        : [],
      manuallyEditedFieldLabels: Array.isArray(entry.manuallyEditedFieldLabels)
        ? entry.manuallyEditedFieldLabels.filter((id): id is string => typeof id === "string")
        : [],
    }))
    .filter((entry) => entry.key && entry.domain);
}

function normalizeLockedFields(value: unknown): StructuredProfileKey[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (field): field is StructuredProfileKey =>
      typeof field === "string" && PROFILE_KEYS.includes(field as StructuredProfileKey),
  );
}

function normalizeCandidateProfile(value?: Partial<CandidateProfile>): CandidateProfile {
  return {
    rawSources: {
      ...DEFAULT_APP_STATE.profile.rawSources,
      ...(value?.rawSources ?? {}),
    },
    structuredProfile: normalizeStructuredProfile(value?.structuredProfile),
    lockedFields: normalizeLockedFields(value?.lockedFields),
    generatedAt: typeof value?.generatedAt === "string" ? value.generatedAt : null,
    preferManualOverrides:
      typeof value?.preferManualOverrides === "boolean"
        ? value.preferManualOverrides
        : true,
  };
}

function migrateLegacyState(result: Record<string, unknown>): AppStorageState {
  const base = cloneDefaultState();
  const appState = result[APP_STATE_KEY];

  if (appState && typeof appState === "object") {
    const typedState = appState as Partial<AppStorageState>;
    return {
      version: 1,
      settings: {
        apiKey:
          typeof typedState.settings?.apiKey === "string"
            ? typedState.settings.apiKey
            : "",
        model:
          typeof typedState.settings?.model === "string"
            ? typedState.settings.model
            : DEFAULT_MODEL,
        customPrompt:
          typeof typedState.settings?.customPrompt === "string"
            ? typedState.settings.customPrompt
            : "",
      },
      profile: normalizeCandidateProfile(typedState.profile),
      history: normalizeHistory(typedState.history),
    };
  }

  const legacyProfile =
    typeof result.personalInfo === "object" && result.personalInfo
      ? (result.personalInfo as Partial<StructuredProfile>)
      : undefined;

  return {
    ...base,
    settings: {
      apiKey: typeof result.apiKey === "string" ? result.apiKey : "",
      model: typeof result.model === "string" ? result.model : DEFAULT_MODEL,
      customPrompt: typeof result.customPrompt === "string" ? result.customPrompt : "",
    },
    profile: {
      ...base.profile,
      rawSources: {
        ...base.profile.rawSources,
        resume: typeof result.resume === "string" ? result.resume : "",
        linkedin: legacyProfile?.linkedin ?? "",
        github: legacyProfile?.github ?? "",
        portfolio: legacyProfile?.portfolio ?? "",
      },
      structuredProfile: normalizeStructuredProfile(legacyProfile),
      lockedFields: [],
      generatedAt: null,
      preferManualOverrides: true,
    },
  };
}

const storage = globalThis.chrome?.storage?.local;

export function getStorageState(): Promise<AppStorageState> {
  return new Promise((resolve, reject) => {
    if (!storage) {
      resolve(cloneDefaultState());
      return;
    }

    storage.get(LEGACY_KEYS, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message ?? "Failed to read storage."));
        return;
      }

      try {
        resolve(migrateLegacyState(result ?? {}));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("Failed to read storage."));
      }
    });
  });
}

let writeQueue: Promise<unknown> = Promise.resolve();

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
  // Serialize writes inside this context, and keep the queue alive on failure.
  const run = writeQueue.then(task, task);
  writeQueue = run.catch(() => undefined);
  return run;
}

/**
 * Cross-context mutual exclusion. Web Locks are shared by every same-origin
 * context (widget iframe, extension page), so a read-modify-write cannot
 * interleave between them. Falls back to the in-context queue when unavailable.
 */
function withCrossContextLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator & { locks?: LockManager })
    ?.locks;

  if (locks?.request) {
    return locks.request("job-extension-storage", task) as Promise<T>;
  }

  return task();
}

/**
 * Reads the latest state, applies the mutator and writes it back under a lock.
 * Use this instead of saveStorageState when the write derives from existing
 * state (history, locks), so two open contexts cannot clobber each other.
 */
export function updateStorageState(
  mutator: (current: AppStorageState) => AppStorageState,
): Promise<AppStorageState> {
  return enqueueWrite(() =>
    withCrossContextLock(async () => {
      const current = await getStorageState();
      const next = mutator(current);
      await saveStorageState(next);
      return next;
    }),
  );
}

/** Notifies when another context writes the app state. */
export function subscribeStorageState(
  listener: (state: AppStorageState) => void,
): () => void {
  const onChanged = globalThis.chrome?.storage?.onChanged;
  if (!onChanged) return () => {};

  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== "local") return;

    const change = changes[APP_STATE_KEY];
    if (!change?.newValue) return;

    try {
      listener(migrateLegacyState({ [APP_STATE_KEY]: change.newValue }));
    } catch {
      // Ignore malformed external state.
    }
  };

  onChanged.addListener(handler);
  return () => onChanged.removeListener(handler);
}

export function saveStorageState(state: AppStorageState): Promise<void> {
  const normalizedState: AppStorageState = {
    version: 1,
    settings: {
      apiKey: state.settings.apiKey,
      model: state.settings.model || DEFAULT_MODEL,
      customPrompt: state.settings.customPrompt,
    },
    profile: normalizeCandidateProfile(state.profile),
    history: normalizeHistory(state.history),
  };

  return new Promise((resolve, reject) => {
    if (!storage) {
      resolve();
      return;
    }

    storage.set(
      {
        [APP_STATE_KEY]: normalizedState,
      },
      () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message ?? "Failed to write storage."));
          return;
        }

        // The legacy keys hold stale copies of the API key and resume.
        storage.remove(
          LEGACY_KEYS.filter((key) => key !== APP_STATE_KEY),
          () => {
            void chrome.runtime.lastError;
            resolve();
          },
        );
      },
    );
  });
}
