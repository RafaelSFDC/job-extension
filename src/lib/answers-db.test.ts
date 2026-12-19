import { describe, expect, it } from "vitest";

import { normalizeFieldKey, siteScopeKey } from "./answers-db";

describe("normalizeFieldKey", () => {
  it("lowercases and strips accents", () => {
    expect(normalizeFieldKey("São Paulo")).toBe("sao paulo");
    expect(normalizeFieldKey("Explícito")).toBe("explicito");
  });

  it("collapses punctuation and whitespace", () => {
    expect(normalizeFieldKey("E-mail:")).toBe("e mail");
    expect(normalizeFieldKey("  Full   Name  ")).toBe("full name");
  });

  it("caps the key length", () => {
    expect(normalizeFieldKey("a".repeat(500)).length).toBe(120);
  });

  it("returns an empty key for empty labels", () => {
    expect(normalizeFieldKey("   ")).toBe("");
  });
});

describe("siteScopeKey", () => {
  it("combines domain and ats", () => {
    expect(siteScopeKey({ domain: "jobs.example.com", ats: "greenhouse" })).toBe(
      "jobs.example.com::greenhouse",
    );
  });
});
