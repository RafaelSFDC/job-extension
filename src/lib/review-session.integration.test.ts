import { beforeEach, describe, expect, it, vi } from "vitest";

import { installChromeMock } from "../test/chrome-mock";
import type { ReviewSession } from "./review-types";

const chromeMock = installChromeMock();

const suggestion = {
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

function session(tabId: number, value: string): ReviewSession {
  return {
    suggestions: [
      { ...suggestion, value, editedValue: value, originalValue: value },
    ],
    summary: {
      pageTitle: "Apply",
      siteUrl: "https://jobs.example.com/apply",
      ats: "generic",
      totalFieldsDetected: 1,
      tabId,
    },
    fillMode: "memory",
    savedAt: new Date().toISOString(),
  } as ReviewSession;
}

beforeEach(() => {
  vi.resetModules();
  chromeMock.local.data.clear();
  chromeMock.session.data.clear();
});

describe("review session persistence", () => {
  it("keeps sessions isolated per tab", async () => {
    const review = await import("./review-session");

    await review.saveReviewSession(1, session(1, "tab one"));
    await review.saveReviewSession(2, session(2, "tab two"));

    expect((await review.loadReviewSession(1))?.suggestions[0].value).toBe(
      "tab one",
    );
    expect((await review.loadReviewSession(2))?.suggestions[0].value).toBe(
      "tab two",
    );
  });

  it("does not notify a tab about its own write (no echo)", async () => {
    const review = await import("./review-session");
    const listener = vi.fn();

    const unsubscribe = review.subscribeReviewSession(1, listener);
    await review.saveReviewSession(1, session(1, "mine"));
    unsubscribe();

    expect(listener).not.toHaveBeenCalled();
  });

  it("notifies about external changes once per distinct content", async () => {
    const review = await import("./review-session");
    const listener = vi.fn();
    const unsubscribe = review.subscribeReviewSession(1, listener);

    chromeMock.session.area.set({ "reviewSession:1": session(1, "external") });
    chromeMock.session.area.set({ "reviewSession:1": session(1, "external") });
    chromeMock.session.area.set({ "reviewSession:1": session(1, "newer") });
    unsubscribe();

    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("ignores changes from another tab", async () => {
    const review = await import("./review-session");
    const listener = vi.fn();
    const unsubscribe = review.subscribeReviewSession(1, listener);

    chromeMock.session.area.set({ "reviewSession:2": session(2, "other") });
    unsubscribe();

    expect(listener).not.toHaveBeenCalled();
  });
});
