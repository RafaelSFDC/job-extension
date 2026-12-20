import { describe, expect, it } from "vitest";

import { shouldLearnFromPage } from "./learning";

const base = {
  ats: "generic",
  applicationRelevantFields: 4,
  widgetEngaged: false,
  hasResumeUpload: false,
};

describe("shouldLearnFromPage", () => {
  it("learns on a recognized ATS without further signals", () => {
    expect(shouldLearnFromPage({ ...base, ats: "greenhouse" })).toBe(true);
    expect(
      shouldLearnFromPage({ ...base, ats: "greenhouse", applicationRelevantFields: 0 }),
    ).toBe(true);
  });

  it("does not learn on a generic page that is not an application", () => {
    expect(
      shouldLearnFromPage({ ...base, applicationRelevantFields: 1, widgetEngaged: true }),
    ).toBe(false);
    expect(
      shouldLearnFromPage({ ...base, applicationRelevantFields: 1, hasResumeUpload: true }),
    ).toBe(false);
  });

  it("does not learn on a generic application-looking page without engagement", () => {
    expect(shouldLearnFromPage(base)).toBe(false);
  });

  it("learns on the exact application threshold with engagement", () => {
    expect(
      shouldLearnFromPage({ ...base, applicationRelevantFields: 2, widgetEngaged: true }),
    ).toBe(true);
  });

  it("learns when the user opened the widget or uploaded a resume", () => {
    expect(shouldLearnFromPage({ ...base, widgetEngaged: true })).toBe(true);
    expect(shouldLearnFromPage({ ...base, hasResumeUpload: true })).toBe(true);
  });
});
