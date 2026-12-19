import * as z from "zod";

import { DEFAULT_APP_STATE, DEFAULT_MODEL } from "./types";
import type { AppStorageState, StructuredProfileKey } from "./types";

export const profileSchema = z.object({
  apiKey: z.string().default(""),
  model: z.string().min(1, "Pick a model").default(DEFAULT_MODEL),
  customPrompt: z.string().default(""),
  preferManualOverrides: z.boolean().default(true),
  rawSources: z.object({
    resume: z.string().default(""),
    linkedin: z.string().default(""),
    github: z.string().default(""),
    portfolio: z.string().default(""),
    notes: z.string().default(""),
  }),
  structuredProfile: z.object({
    fullName: z.string().default(""),
    email: z.union([z.literal(""), z.email("Invalid email")]).default(""),
    phone: z.string().default(""),
    linkedin: z.string().default(""),
    github: z.string().default(""),
    portfolio: z.string().default(""),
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
});

export type ProfileFormValues = z.output<typeof profileSchema>;

export const EMPTY_PROFILE_FORM_VALUES: ProfileFormValues = {
  apiKey: "",
  model: DEFAULT_MODEL,
  customPrompt: "",
  preferManualOverrides: true,
  rawSources: DEFAULT_APP_STATE.profile.rawSources,
  structuredProfile: DEFAULT_APP_STATE.profile.structuredProfile,
};

export function mapStateToFormValues(state: AppStorageState): ProfileFormValues {
  return {
    apiKey: state.settings.apiKey,
    model: state.settings.model || DEFAULT_MODEL,
    customPrompt: state.settings.customPrompt,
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