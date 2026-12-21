import * as z from "zod";

import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_APP_STATE,
  DEFAULT_MODEL,
  SUPPORTED_MODEL_IDS,
  type AiProvider,
} from "./types";
import type { AppStorageState, StructuredProfileKey } from "./types";

// http(s) only: z.url alone would accept javascript:/mailto: links.
const optionalUrl = z
  .union([
    z.literal(""),
    z.url({
      protocol: /^https?$/,
      error: "Enter a full URL starting with http:// or https://",
    }),
  ])
  .default("");

export const profileSchema = z
  .object({
    apiKey: z.string().trim().default(""),
    // Kept as a string so the form value type stays simple; the schema
    // validates it against the selected provider below.
    model: z.string().trim().default(DEFAULT_MODEL),
    customPrompt: z.string().default(""),
    provider: z.enum(["gemini", "openai", "ollama"]).default(DEFAULT_AI_PROVIDER),
    baseUrl: z.string().trim().default(""),
    preferManualOverrides: z.boolean().default(true),
    rawSources: z.object({
      resume: z.string().default(""),
      linkedin: optionalUrl,
      github: optionalUrl,
      portfolio: optionalUrl,
      notes: z.string().default(""),
    }),
    structuredProfile: z.object({
      fullName: z.string().default(""),
      email: z
        .string()
        .trim()
        .default("")
        .refine(
          (value) => value === "" || z.email().safeParse(value).success,
          "Invalid email",
        ),
      phone: z.string().default(""),
      linkedin: optionalUrl,
      github: optionalUrl,
      portfolio: optionalUrl,
      city: z.string().default(""),
      state: z.string().default(""),
      country: z.string().default(""),
      zipCode: z.string().default(""),
      currentRole: z.string().default(""),
      yearsOfExperience: z.string().default(""),
      salaryExpectation: z.string().default(""),
      noticePeriod: z.string().default(""),
      highestDegree: z.string().default(""),
      university: z.string().default(""),
      englishLevel: z.string().default(""),
    }),
  })
  .superRefine((values, context) => {
    if (!values.model) {
      context.addIssue({
        code: "custom",
        path: ["model"],
        message: "Enter a model",
      });
    }

    if (
      values.provider === "gemini" &&
      !(SUPPORTED_MODEL_IDS as readonly string[]).includes(values.model)
    ) {
      context.addIssue({
        code: "custom",
        path: ["model"],
        message: "Pick a supported Gemini model",
      });
    }

    if (
      (values.provider === "openai" || values.provider === "ollama") &&
      !values.baseUrl
    ) {
      context.addIssue({
        code: "custom",
        path: ["baseUrl"],
        message: "Enter a base URL",
      });
    }
  });

export type ProfileFormValues = z.output<typeof profileSchema>;

export const EMPTY_PROFILE_FORM_VALUES: ProfileFormValues = {
  apiKey: "",
  model: DEFAULT_MODEL,
  customPrompt: "",
  provider: DEFAULT_AI_PROVIDER,
  baseUrl: "",
  preferManualOverrides: true,
  rawSources: DEFAULT_APP_STATE.profile.rawSources,
  structuredProfile: DEFAULT_APP_STATE.profile.structuredProfile,
};

function defaultBaseUrl(provider: AiProvider) {
  if (provider === "openai") return DEFAULT_OPENAI_BASE_URL;
  if (provider === "ollama") return DEFAULT_OLLAMA_BASE_URL;
  return "";
}

export function mapStateToFormValues(state: AppStorageState): ProfileFormValues {
  return {
    apiKey: state.settings.apiKey,
    model: state.settings.model || DEFAULT_MODEL,
    customPrompt: state.settings.customPrompt,
    provider: state.settings.provider ?? DEFAULT_AI_PROVIDER,
    baseUrl:
      state.settings.baseUrl ||
      defaultBaseUrl(state.settings.provider ?? DEFAULT_AI_PROVIDER),
    preferManualOverrides: state.profile.preferManualOverrides,
    rawSources: state.profile.rawSources,
    structuredProfile: state.profile.structuredProfile,
  };
}

export function buildCandidateProfile(
  values: ProfileFormValues,
  lockedFields: StructuredProfileKey[],
  generatedAt: string | null,
) {
  return {
    rawSources: {
      ...values.rawSources,
      linkedin: values.rawSources.linkedin || values.structuredProfile.linkedin,
      github: values.rawSources.github || values.structuredProfile.github,
      portfolio: values.rawSources.portfolio || values.structuredProfile.portfolio,
    },
    structuredProfile: {
      ...values.structuredProfile,
      linkedin: values.structuredProfile.linkedin || values.rawSources.linkedin,
      github: values.structuredProfile.github || values.rawSources.github,
      portfolio: values.structuredProfile.portfolio || values.rawSources.portfolio,
    },
    lockedFields,
    generatedAt,
    preferManualOverrides: values.preferManualOverrides,
  };
}