import { describe, expect, it } from "vitest";

import {
  buildCandidateProfile,
  mapStateToFormValues,
  profileSchema,
  type ProfileFormValues,
} from "./profile-schema";
import { DEFAULT_APP_STATE, DEFAULT_OLLAMA_BASE_URL } from "./types";

const baseValues: ProfileFormValues = {
  apiKey: "",
  model: "gemini-2.5-flash",
  customPrompt: "",
  provider: "gemini",
  baseUrl: "",
  preferManualOverrides: true,
  rawSources: {
    resume: "",
    linkedin: "",
    github: "",
    portfolio: "",
    notes: "",
  },
  structuredProfile: {
    fullName: "",
    email: "",
    phone: "",
    linkedin: "",
    github: "",
    portfolio: "",
    city: "",
    state: "",
    country: "",
    zipCode: "",
    currentRole: "",
    yearsOfExperience: "",
    salaryExpectation: "",
    noticePeriod: "",
    highestDegree: "",
    university: "",
    englishLevel: "",
  },
};

describe("profileSchema", () => {
  it("accepts an empty email", () => {
    expect(profileSchema.parse(baseValues).structuredProfile.email).toBe("");
  });

  it("accepts a valid email", () => {
    const values = {
      ...baseValues,
      structuredProfile: { ...baseValues.structuredProfile, email: "me@example.com" },
    };
    expect(profileSchema.parse(values).structuredProfile.email).toBe("me@example.com");
  });

  it("rejects a malformed email", () => {
    const values = {
      ...baseValues,
      structuredProfile: { ...baseValues.structuredProfile, email: "not-an-email" },
    };
    expect(() => profileSchema.parse(values)).toThrow();
  });

  it("requires a model", () => {
    expect(() => profileSchema.parse({ ...baseValues, model: "" })).toThrow();
  });

  it("rejects unsupported Gemini models", () => {
    expect(() =>
      profileSchema.parse({ ...baseValues, model: "not-a-model" }),
    ).toThrow();
  });

  it("accepts custom models for non-Gemini providers", () => {
    const values = profileSchema.parse({
      ...baseValues,
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o",
    });

    expect(values.model).toBe("gpt-4o");
  });

  it("rejects a malformed URL", () => {
    const values = {
      ...baseValues,
      rawSources: { ...baseValues.rawSources, linkedin: "linkedin.com/in/me" },
    };
    expect(() => profileSchema.parse(values)).toThrow();
  });
});

describe("mapStateToFormValues", () => {
  it("maps settings and profile into form values", () => {
    const state = {
      ...DEFAULT_APP_STATE,
      settings: { apiKey: "key", model: "gemini-2.5-pro", customPrompt: "be concise" },
    };

    const values = mapStateToFormValues(state);
    expect(values.apiKey).toBe("key");
    expect(values.model).toBe("gemini-2.5-pro");
    expect(values.customPrompt).toBe("be concise");
    expect(values.preferManualOverrides).toBe(true);
  });

  it("defaults the Ollama base URL", () => {
    const values = mapStateToFormValues({
      ...DEFAULT_APP_STATE,
      settings: {
        ...DEFAULT_APP_STATE.settings,
        apiKey: "",
        model: "llama3.2",
        provider: "ollama",
      },
    });

    expect(values.provider).toBe("ollama");
    expect(values.baseUrl).toBe(DEFAULT_OLLAMA_BASE_URL);
  });
});

describe("buildCandidateProfile", () => {
  it("mirrors structured links into raw sources and back", () => {
    const values = {
      ...baseValues,
      rawSources: { ...baseValues.rawSources, github: "" },
      structuredProfile: {
        ...baseValues.structuredProfile,
        github: "https://github.com/me",
        linkedin: "https://linkedin.com/in/me",
      },
    };

    const profile = buildCandidateProfile(values, ["email"], "2026-01-01T00:00:00Z");
    expect(profile.rawSources.github).toBe("https://github.com/me");
    expect(profile.structuredProfile.linkedin).toBe("https://linkedin.com/in/me");
    expect(profile.lockedFields).toEqual(["email"]);
    expect(profile.generatedAt).toBe("2026-01-01T00:00:00Z");
  });
});
