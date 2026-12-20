import { describe, expect, it } from "vitest";

import { mergeFrameScans, parseFrameFieldId } from "./frames";
import type { FieldDescriptor } from "./types";

function field(id: string, label = "Email"): FieldDescriptor {
  return {
    id,
    tagName: "INPUT",
    type: "text",
    name: id,
    placeholder: "",
    label,
    required: false,
    context: "",
    group: "",
    componentKind: "native-input",
    riskLevel: "low",
    currentValue: "",
  };
}

describe("parseFrameFieldId", () => {
  it("splits the frame prefix", () => {
    expect(parseFrameFieldId("f3:field-abc")).toEqual({
      frameId: 3,
      localId: "field-abc",
    });
  });

  it("keeps colons inside the local id", () => {
    expect(parseFrameFieldId("f1:a:b:c")).toEqual({ frameId: 1, localId: "a:b:c" });
  });

  it("defaults to the top frame without a prefix", () => {
    expect(parseFrameFieldId("field-abc")).toEqual({
      frameId: 0,
      localId: "field-abc",
    });
  });
});

describe("mergeFrameScans", () => {
  it("prefixes ids per frame so duplicates stay unique", () => {
    const merged = mergeFrameScans([
      { frameId: 0, response: { fields: [field("same")], jobDescription: "jd", pageTitle: "Top", siteUrl: "https://jobs.example.com/apply", ats: "greenhouse" } },
      { frameId: 2, response: { fields: [field("same")], jobDescription: "inner", pageTitle: "Frame", siteUrl: "https://boards.greenhouse.io/embed", ats: "generic" } },
    ]);

    expect(merged.fields.map((item) => item.id)).toEqual(["f0:same", "f2:same"]);
  });

  it("takes metadata only from the top frame", () => {
    const merged = mergeFrameScans([
      { frameId: 0, response: null },
      { frameId: 4, response: { fields: [], jobDescription: "inner", pageTitle: "Frame", siteUrl: "https://ads.example.net", ats: "generic" } },
    ]);

    expect(merged.siteUrl).toBe("");
    expect(merged.pageTitle).toBe("");
    expect(merged.ats).toBe("generic");
  });

  it("tolerates missing responses", () => {
    const merged = mergeFrameScans([
      { frameId: 0, response: { fields: [], jobDescription: "", pageTitle: "", siteUrl: "https://x.test", ats: "generic" } },
      { frameId: 1, response: null },
    ]);

    expect(merged.fields).toEqual([]);
    expect(merged.siteUrl).toBe("https://x.test");
  });

  it("caps the merged field list and flags truncation", () => {
    const many = (prefix: string) =>
      Array.from({ length: 200 }, (_, index) => field(`${prefix}-${index}`));

    const merged = mergeFrameScans([
      { frameId: 0, response: { fields: many("a"), jobDescription: "", pageTitle: "", siteUrl: "https://x.test", ats: "generic" } },
      { frameId: 1, response: { fields: many("b"), jobDescription: "", pageTitle: "", siteUrl: "", ats: "generic" } },
    ]);

    expect(merged.fields).toHaveLength(250);
    expect(merged.truncated).toBe(true);
  });

  it("keeps a truncation flag reported by a frame", () => {
    const merged = mergeFrameScans([
      { frameId: 0, response: { fields: [], truncated: true, jobDescription: "", pageTitle: "", siteUrl: "https://x.test", ats: "generic" } },
    ]);

    expect(merged.truncated).toBe(true);
  });
});
