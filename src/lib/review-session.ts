/**
 * Persists the current review (suggestions, summary, fill mode) in
 * `chrome.storage.session`: it survives closing/reopening the widget and is
 * shared between widget instances of the same tab, and it is cleared when
 * Chrome exits.
 *
 * Sessions are keyed per tab so two applications open at once do not wipe each
 * other. Writes are serialized and content-deduplicated (the timestamp is
 * excluded), so two instances cannot ping-pong updates forever.
 */

import type { FillMode } from "./types";
import type { ReviewSession, ReviewSuggestion, ReviewSummary } from "./review-types";

const REVIEW_SESSION_KEY = "reviewSession";
const FILL_MODES: FillMode[] = ["memory", "ai-empty", "ai-full"];

function sessionKey(tabId: number | null) {
  return tabId === null ? REVIEW_SESSION_KEY : `${REVIEW_SESSION_KEY}:${tabId}`;
}

/** Content last written or received per key, to suppress echoes and no-op writes. */
const lastKnownContent = new Map<string, string>();
/** Contents this context wrote, so late echoes of our own writes are ignored. */
const ownContents = new Map<string, Set<string>>();

let writeQueue: Promise<void> = Promise.resolve();

function sessionArea(): chrome.storage.StorageArea | null {
  try {
    return globalThis.chrome?.storage?.session ?? null;
  } catch {
    return null;
  }
}

function sessionContent(session: ReviewSession) {
  return JSON.stringify({
    suggestions: session.suggestions,
    summary: session.summary,
    fillMode: session.fillMode,
  });
}

function rememberOwnContent(key: string, content: string) {
  const contents = ownContents.get(key) ?? new Set<string>();
  contents.add(content);

  // Bound the set: only the most recent writes can still echo.
  while (contents.size > 20) {
    const oldest = contents.values().next().value;
    if (oldest === undefined) break;
    contents.delete(oldest);
  }

  ownContents.set(key, contents);
}

function normalizeSuggestion(value: unknown): ReviewSuggestion | null {
  if (!value || typeof value !== "object") return null;

  const candidate = value as Partial<ReviewSuggestion>;
  if (typeof candidate.fieldId !== "string" || typeof candidate.label !== "string") {
    return null;
  }
  if (typeof candidate.value !== "string") return null;

  const source = candidate.source;
  const confidence = candidate.confidence;
  const riskLevel = candidate.riskLevel;

  return {
    fieldId: candidate.fieldId,
    label: candidate.label,
    value: candidate.value,
    source:
      source === "manual" ||
      source === "profile" ||
      source === "rules" ||
      source === "memory" ||
      source === "ai"
        ? source
        : "ai",
    confidence:
      confidence === "high" || confidence === "medium" || confidence === "low"
        ? confidence
        : "medium",
    reason: typeof candidate.reason === "string" ? candidate.reason : "",
    needsReview: Boolean(candidate.needsReview),
    riskLevel:
      riskLevel === "high" || riskLevel === "medium" || riskLevel === "low"
        ? riskLevel
        : "low",
    accepted: Boolean(candidate.accepted),
    editedValue:
      typeof candidate.editedValue === "string" ? candidate.editedValue : candidate.value,
    originalValue:
      typeof candidate.originalValue === "string"
        ? candidate.originalValue
        : candidate.value,
    applyStatus:
      candidate.applyStatus === "applied" || candidate.applyStatus === "failed"
        ? candidate.applyStatus
        : null,
  };
}

function normalizeSummary(value: unknown): ReviewSummary | null {
  if (!value || typeof value !== "object") return null;

  const candidate = value as Partial<ReviewSummary>;
  if (typeof candidate.siteUrl !== "string") return null;
  if (
    typeof candidate.tabId !== "number" ||
    !Number.isInteger(candidate.tabId) ||
    candidate.tabId < 0
  ) {
    return null;
  }

  return {
    pageTitle: typeof candidate.pageTitle === "string" ? candidate.pageTitle : "",
    siteUrl: candidate.siteUrl,
    ats: typeof candidate.ats === "string" ? candidate.ats : "generic",
    totalFieldsDetected:
      typeof candidate.totalFieldsDetected === "number"
        ? candidate.totalFieldsDetected
        : 0,
    tabId: candidate.tabId,
  };
}

export function normalizeReviewSession(value: unknown): ReviewSession | null {
  if (!value || typeof value !== "object") return null;

  const candidate = value as Partial<ReviewSession>;
  if (!Array.isArray(candidate.suggestions)) return null;

  const suggestions = candidate.suggestions
    .map(normalizeSuggestion)
    .filter((suggestion): suggestion is ReviewSuggestion => suggestion !== null);

  const fillMode = FILL_MODES.includes(candidate.fillMode as FillMode)
    ? (candidate.fillMode as FillMode)
    : "memory";

  return {
    suggestions,
    summary: normalizeSummary(candidate.summary),
    fillMode,
    savedAt: typeof candidate.savedAt === "string" ? candidate.savedAt : "",
  };
}

export function loadReviewSession(tabId: number | null = null): Promise<ReviewSession | null> {
  const key = sessionKey(tabId);
  const area = sessionArea();
  if (!area) return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      area.get([key], (result) => {
        void chrome.runtime.lastError;
        const session = normalizeReviewSession(result?.[key]);
        if (session) lastKnownContent.set(key, sessionContent(session));
        resolve(session);
      });
    } catch {
      resolve(null);
    }
  });
}

export function saveReviewSession(
  tabId: number | null,
  session: ReviewSession,
): Promise<void> {
  const key = sessionKey(tabId);
  const content = sessionContent(session);

  const forget = () => {
    // Only clear the marker if it still belongs to this content: a newer
    // queued write may already have replaced it.
    if (lastKnownContent.get(key) === content) lastKnownContent.delete(key);
    ownContents.get(key)?.delete(content);
  };

  const write = () => {
    // Checked at execution time, not call time: an older queued write must
    // not resurrect content a newer one already superseded.
    if (content === lastKnownContent.get(key)) return Promise.resolve();

    lastKnownContent.set(key, content);
    rememberOwnContent(key, content);

    const area = sessionArea();
    if (!area) return Promise.resolve();

    return new Promise<void>((resolve) => {
      try {
        area.set({ [key]: session }, () => {
          // A failed write must not be remembered as known, or it is never
          // retried. Forget it so the next save tries again.
          if (chrome.runtime.lastError) forget();
          resolve();
        });
      } catch {
        forget();
        resolve();
      }
    });
  };

  // Serialize writes so an older write cannot finish after a newer one and
  // be mistaken for an external change.
  writeQueue = writeQueue.then(write, write);
  return writeQueue;
}

/**
 * Drops the stored session of a tab when it closes, so a reused tab id can
 * never surface a previous tab's review.
 */
export function attachReviewSessionCleanup(): () => void {
  const onRemoved = globalThis.chrome?.tabs?.onRemoved;
  if (!onRemoved) return () => {};

  const handler = (tabId: number) => {
    const key = sessionKey(tabId);
    lastKnownContent.delete(key);
    ownContents.delete(key);

    try {
      sessionArea()?.remove([key], () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // Nothing to clean up.
    }
  };

  onRemoved.addListener(handler);
  return () => onRemoved.removeListener(handler);
}

export function subscribeReviewSession(
  tabId: number | null,
  listener: (session: ReviewSession) => void,
): () => void {
  const onChanged = globalThis.chrome?.storage?.onChanged;
  if (!onChanged) return () => {};

  const key = sessionKey(tabId);

  const handler = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ) => {
    if (areaName !== "session") return;

    const change = changes[key];
    if (!change?.newValue) return;

    const session = normalizeReviewSession(change.newValue);
    if (!session) return;

    const content = sessionContent(session);

    // Ignore echoes of our own writes, even late ones.
    if (ownContents.get(key)?.has(content)) return;
    if (content === lastKnownContent.get(key)) return;

    lastKnownContent.set(key, content);
    listener(session);
  };

  onChanged.addListener(handler);
  return () => onChanged.removeListener(handler);
}
