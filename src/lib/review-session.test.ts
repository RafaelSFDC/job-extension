import { describe, expect, it } from "vitest";

import {
  loadReviewSession,
  normalizeReviewSession,
  saveReviewSession,
  subscribeReviewSession,
} from "./review-session";

const validSuggestion = {
  fieldId: "f0:field-1",
  label: "Email",
  value: "me@example.com",
  source: "profile",
  confidence: "high",
  reason: "Matched email field.",
  needsReview: false,
  riskLevel: "low",
  accepted: true,
  editedValue: "me@example.com",
  originalValue: "me@example.com",
  applyStatus: null,
};

describe("normalizeReviewSession", () => {
  it("rejects malformed payloads", () => {
    expect(normalizeReviewSession(undefined)).toBeNull();
    expect(normalizeReviewSession({ suggestions: "nope" })).toBeNull();
  });

  it("drops invalid suggestions and defaults the fill mode", () => {
    const session = normalizeReviewSession({
      suggestions: [validSuggestion, { label: "No id" }, null],
      summary: null,
      fillMode: "not-a-mode",
    });

    expect(session).not.toBeNull();
    expect(session!.suggestions).toHaveLength(1);
    expect(session!.suggestions[0].fieldId).toBe("f0:field-1");
    expect(session!.fillMode).toBe("memory");
    expect(session!.summary).toBeNull();
  });

  it("keeps a valid summary", () => {
    const session = normalizeReviewSession({
      suggestions: [],
      summary: {
        pageTitle: "Apply",
        siteUrl: "https://jobs.example.com/apply",
        ats: "lever",
        totalFieldsDetected: 12,
        tabId: 7,
      },
      fillMode: "ai-empty",
    });

    expect(session!.summary).toEqual({
      pageTitle: "Apply",
      siteUrl: "https://jobs.example.com/apply",
      ats: "lever",
      totalFieldsDetected: 12,
      tabId: 7,
    });
    expect(session!.fillMode).toBe("ai-empty");
  });
});

// jsdom has no chrome.storage.session: these exercise the graceful fallback.
describe("review session without chrome.storage.session", () => {
  it("resolves null on load", async () => {
    await expect(loadReviewSession()).resolves.toBeNull();
  });

  it("resolves on save", async () => {
    await expect(
      saveReviewSession(null, {
        suggestions: [validSuggestion as never],
        summary: null,
        fillMode: "memory",
        savedAt: new Date().toISOString(),
      }),
    ).resolves.toBeUndefined();
  });

  it("returns a working unsubscribe", () => {
    const unsubscribe = subscribeReviewSession(null, () => {});
    expect(typeof unsubscribe).toBe("function");
    expect(() => unsubscribe()).not.toThrow();
  });

  it("rejects a summary with an invalid tab id", () => {
    const session = normalizeReviewSession({
      suggestions: [],
      summary: { siteUrl: "https://example.com", tabId: Number.NaN },
      fillMode: "memory",
    });

    expect(session!.summary).toBeNull();
  });
});
