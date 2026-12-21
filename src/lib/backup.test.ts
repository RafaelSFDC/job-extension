import { describe, expect, it } from "vitest";

import type { AnswerRecord } from "./answers-db";
import { buildBackup, parseBackup } from "./backup";
import { DEFAULT_APP_STATE } from "./types";

function answer(overrides: Partial<AnswerRecord> = {}): AnswerRecord {
  return {
    key: "global:fullName",
    scope: "global",
    fieldKey: "fullName",
    label: "Full name",
    value: "Ada",
    riskLevel: "low",
    source: "observed",
    updatedAt: 1,
    lastUsedAt: 1,
    usedOn: [],
    ...overrides,
  };
}

describe("backup", () => {
  it("exports settings without the API key by default", () => {
    const state = structuredClone(DEFAULT_APP_STATE);
    state.settings.apiKey = "secret";

    const bundle = buildBackup(state, [], { includeApiKey: false });
    expect(bundle.apiKeyIncluded).toBe(false);
    expect(bundle.settings.apiKey).toBe("");

    const parsed = parseBackup(bundle);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.bundle.settings.apiKey).toBe("");
  });

  it("includes the API key when requested", () => {
    const state = structuredClone(DEFAULT_APP_STATE);
    state.settings.apiKey = "secret";

    const parsed = parseBackup(buildBackup(state, [], { includeApiKey: true }));

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.bundle.settings.apiKey).toBe("secret");
  });

  it("filters invalid or high-risk answers", () => {
    const state = structuredClone(DEFAULT_APP_STATE);
    const bundle = buildBackup(state, [
      answer(),
      answer({
        key: "global:ssn",
        fieldKey: "ssn",
        label: "Social security number",
        riskLevel: "high",
      }),
    ]);

    const parsed = parseBackup(bundle);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.bundle.answers).toHaveLength(1);
    expect(parsed.bundle.answers[0].fieldKey).toBe("fullName");
  });

  it("rejects foreign or unsupported backups", () => {
    expect(parseBackup({ app: "other", version: 1 }).ok).toBe(false);
    expect(parseBackup({ app: "job-extension", version: 2 }).ok).toBe(false);
  });
});