import type { ProfileFormValues } from "@/lib/profile-schema";

export type CompletenessSection = {
  id: string;
  label: string;
  hint: string;
  done: boolean;
};

export function computeCompleteness(
  values: ProfileFormValues,
): CompletenessSection[] {
  const profile = values.structuredProfile;
  const raw = values.rawSources;

  return [
    {
      id: "contact",
      label: "Contact",
      hint: "Name, email and phone",
      done: Boolean(profile.fullName && profile.email && profile.phone),
    },
    {
      id: "links",
      label: "Links",
      hint: "LinkedIn, GitHub or portfolio",
      done: Boolean(raw.linkedin || raw.github || raw.portfolio),
    },
    {
      id: "location",
      label: "Location",
      hint: "City and country",
      done: Boolean(profile.city && profile.country),
    },
    {
      id: "experience",
      label: "Experience",
      hint: "Role, years and resume",
      done: Boolean(profile.currentRole && profile.yearsOfExperience && raw.resume),
    },
    {
      id: "education",
      label: "Education",
      hint: "Degree or university",
      done: Boolean(profile.highestDegree || profile.university),
    },
    {
      id: "preferences",
      label: "Preferences",
      hint: "English, notice period, salary",
      done: Boolean(
        profile.englishLevel || profile.noticePeriod || profile.salaryExpectation,
      ),
    },
  ];
}