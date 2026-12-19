import type { FillMode, FillSuggestion } from "./types";

export type ReviewSuggestion = FillSuggestion & {
  accepted: boolean;
  editedValue: string;
  originalValue: string;
  applyStatus: "applied" | "failed" | null;
};

export type ReviewSummary = {
  pageTitle: string;
  siteUrl: string;
  ats: string;
  totalFieldsDetected: number;
  /** The tab that was analyzed; apply/highlight must target it, not "whatever is active now". */
  tabId: number;
};

/**
 * The in-progress review, persisted so it survives closing the widget and is
 * shared between open widget instances.
 */
export type ReviewSession = {
  suggestions: ReviewSuggestion[];
  summary: ReviewSummary | null;
  fillMode: FillMode;
  savedAt: string;
};
