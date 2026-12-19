import { describe, expect, it } from "vitest";

import { computeCompleteness } from "./completeness";
import { EMPTY_PROFILE_FORM_VALUES } from "./profile-schema";

function sectionDone(values: typeof EMPTY_PROFILE_FORM_VALUES, id: string) {
  return computeCompleteness(values).find((section) => section.id === id)?.done;
}

describe("computeCompleteness", () => {
  it("reports nothing complete for an empty profile", () => {
    const sections = computeCompleteness(EMPTY_PROFILE_FORM_VALUES);
    expect(sections.every((section) => !section.done)).toBe(true);
  });

  it("marks contact complete only with name, email and phone", () => {
    const partial = {
      ...EMPTY_PROFILE_FORM_VALUES,
      structuredProfile: {
        ...EMPTY_PROFILE_FORM_VALUES.structuredProfile,
        fullName: "Ada",
        email: "ada@example.com",
      },
    };
    expect(sectionDone(partial, "contact")).toBe(false);

    const full = {
      ...partial,
      structuredProfile: { ...partial.structuredProfile, phone: "+55 11 99999-0000" },
    };
    expect(sectionDone(full, "contact")).toBe(true);
  });

  it("marks links complete from any raw link", () => {
    const values = {
      ...EMPTY_PROFILE_FORM_VALUES,
      rawSources: {
        ...EMPTY_PROFILE_FORM_VALUES.rawSources,
        portfolio: "https://me.dev",
      },
    };
    expect(sectionDone(values, "links")).toBe(true);
  });

  it("marks education complete with degree or university", () => {
    const values = {
      ...EMPTY_PROFILE_FORM_VALUES,
      structuredProfile: {
        ...EMPTY_PROFILE_FORM_VALUES.structuredProfile,
        university: "USP",
      },
    };
    expect(sectionDone(values, "education")).toBe(true);
  });
});
