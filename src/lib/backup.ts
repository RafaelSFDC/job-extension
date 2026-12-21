import type { AnswerRecord } from "./answers-db";
import {
  normalizeCandidateProfile,
  normalizeHistory,
  normalizeSettings,
} from "./storage";
import type { CandidateProfile, SiteHistoryEntry } from "./types";

export const BACKUP_APP = "job-extension";
export const BACKUP_VERSION = 1;

export type BackupBundle = {
  app: typeof BACKUP_APP;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  apiKeyIncluded: boolean;
  settings: ReturnType<typeof normalizeSettings>;
  profile: CandidateProfile;
  history: SiteHistoryEntry[];
  answers: AnswerRecord[];
};

type ParseResult =
  | { ok: true; bundle: BackupBundle }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isAnswerRecord(value: unknown): value is AnswerRecord {
  if (!isRecord(value)) return false;

  return (
    typeof value.key === "string" &&
    (value.scope === "global" || value.scope === "site") &&
    typeof value.fieldKey === "string" &&
    typeof value.label === "string" &&
    typeof value.value === "string" &&
    (value.riskLevel === "low" || value.riskLevel === "medium") &&
    (value.source === "applied" || value.source === "observed") &&
    typeof value.updatedAt === "number" &&
    typeof value.lastUsedAt === "number" &&
    Array.isArray(value.usedOn) &&
    value.usedOn.every((entry) => typeof entry === "string")
  );
}

export function buildBackup(
  state: {
    settings: ReturnType<typeof normalizeSettings>;
    profile: CandidateProfile;
    history: SiteHistoryEntry[];
  },
  answers: AnswerRecord[],
  options: { includeApiKey?: boolean } = {},
): BackupBundle {
  const includeApiKey = options.includeApiKey ?? false;

  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    apiKeyIncluded: includeApiKey,
    settings: includeApiKey
      ? state.settings
      : { ...state.settings, apiKey: "" },
    profile: state.profile,
    history: state.history,
    answers,
  };
}

export function parseBackup(raw: unknown): ParseResult {
  if (!isRecord(raw)) {
    return { ok: false, error: "This is not a backup file." };
  }

  if (raw.app !== BACKUP_APP) {
    return { ok: false, error: "This backup is not from Job Autofill." };
  }

  if (raw.version !== BACKUP_VERSION) {
    return {
      ok: false,
      error: `Unsupported backup version: ${String(raw.version)}.`,
    };
  }

  if (!isRecord(raw.settings)) {
    return { ok: false, error: "The backup has invalid settings." };
  }

  if (!isRecord(raw.profile)) {
    return { ok: false, error: "The backup has an invalid profile." };
  }

  if (raw.answers !== undefined && !Array.isArray(raw.answers)) {
    return { ok: false, error: "The backup has invalid answers." };
  }

  const apiKeyIncluded = raw.apiKeyIncluded === true;
  const settings = normalizeSettings(raw.settings);
  const safeSettings = apiKeyIncluded
    ? settings
    : { ...settings, apiKey: "" };

  if (!safeSettings.model.trim()) {
    return { ok: false, error: "The backup has an empty model." };
  }

  return {
    ok: true,
    bundle: {
      app: BACKUP_APP,
      version: BACKUP_VERSION,
      exportedAt:
        typeof raw.exportedAt === "string" ? raw.exportedAt : new Date().toISOString(),
      apiKeyIncluded,
      settings: safeSettings,
      profile: normalizeCandidateProfile(raw.profile),
      history: normalizeHistory(raw.history),
      answers: Array.isArray(raw.answers)
        ? raw.answers.filter(isAnswerRecord)
        : [],
    },
  };
}