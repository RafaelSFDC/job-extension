import { GoogleGenerativeAI } from "@google/generative-ai";
import {
  DEFAULT_MODEL,
  PROFILE_KEYS,
  type CandidateProfile,
  type FieldDescriptor,
  type FillSuggestion,
  type SiteHistoryEntry,
  type StructuredProfile,
  type StructuredProfileKey,
} from "../lib/types";

type FillFormRequest = {
  action?: string;
  payload?: FillFormPayload;
};

type GenerateProfileRequest = {
  action?: string;
  payload?: GenerateProfilePayload;
};

type FillFormPayload = {
  fields: FieldDescriptor[];
  jobDescription: string;
  pageTitle: string;
  siteUrl: string;
  ats: string;
  profile: CandidateProfile;
  settings: {
    apiKey: string;
    model: string;
    customPrompt: string;
  };
  siteHistory?: SiteHistoryEntry;
};

type GenerateProfilePayload = {
  profile: CandidateProfile;
  settings: {
    apiKey: string;
    model: string;
    customPrompt: string;
  };
};

type FillFormResponse = {
  success: boolean;
  suggestions?: FillSuggestion[];
  error?: string;
};

type GenerateProfileResponse = {
  success: boolean;
  profile?: StructuredProfile;
  generatedAt?: string;
  error?: string;
};

type SuggestionCategory =
  | "identity"
  | "professional"
  | "short"
  | "cover-letter";

chrome.action.onClicked.addListener((tab) => {
  if (!tab.id) return;

  chrome.tabs.sendMessage(tab.id, { action: "TOGGLE_OVERLAY_WIDGET" }, () => {
    if (chrome.runtime.lastError) {
      console.warn("Unable to toggle overlay widget:", chrome.runtime.lastError.message);
    }
  });
});

chrome.runtime.onMessage.addListener(
  (
    request: FillFormRequest | GenerateProfileRequest,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: FillFormResponse | GenerateProfileResponse) => void,
  ) => {
    if (request.action === "FILL_FORM") {
      handleFillForm((request as FillFormRequest).payload).then(sendResponse);
      return true;
    }

    if (request.action === "GENERATE_PROFILE") {
      handleGenerateProfile((request as GenerateProfileRequest).payload).then(
        sendResponse,
      );
      return true;
    }

    return false;
  },
);

async function handleFillForm(payload?: FillFormPayload): Promise<FillFormResponse> {
  if (!payload) {
    return { success: false, error: "Missing form payload." };
  }

  const { fields, jobDescription, pageTitle, siteUrl, ats, profile, settings, siteHistory } =
    payload;

  try {
    const ruleSuggestions = buildRuleSuggestions(fields, profile, siteHistory);
    const suggestedIds = new Set(ruleSuggestions.map((suggestion) => suggestion.fieldId));
    const unresolvedFields = fields.filter((field) => !suggestedIds.has(field.id));

    const aiSuggestions =
      unresolvedFields.length === 0
        ? []
        : await buildAISuggestions(
            unresolvedFields,
            {
              jobDescription,
              pageTitle,
              siteUrl,
              ats,
              profile,
              settings,
            },
          );

    const suggestions = [...ruleSuggestions, ...aiSuggestions].sort(sortSuggestions);
    return { success: true, suggestions };
  } catch (error) {
    console.error("Gemini API Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown Gemini error",
    };
  }
}

async function buildAISuggestions(
  fields: FieldDescriptor[],
  input: Omit<FillFormPayload, "fields" | "siteHistory">,
) {
  const { profile, settings, jobDescription, pageTitle, siteUrl, ats } = input;

  const genAI = new GoogleGenerativeAI(settings.apiKey);
  const model = genAI.getGenerativeModel({
    model: settings.model || DEFAULT_MODEL,
  });

  const categories = new Map<SuggestionCategory, FieldDescriptor[]>();
  for (const field of fields) {
    const category = categorizeField(field);
    categories.set(category, [...(categories.get(category) ?? []), field]);
  }

  const suggestions: FillSuggestion[] = [];

  for (const [category, categoryFields] of categories.entries()) {
    const prompt = buildCategoryPrompt(category, categoryFields, {
      profile,
      jobDescription,
      pageTitle,
      siteUrl,
      ats,
      customPrompt: settings.customPrompt,
    });

    const result = await model.generateContent(prompt);
    const response = await result.response;
    const text = response.text().trim();
    const jsonMatch = text.match(/\[[\s\S]*\]|\{[\s\S]*\}/);

    if (!jsonMatch) {
      continue;
    }

    const parsed = JSON.parse(jsonMatch[0]) as
      | Array<Record<string, unknown>>
      | Record<string, unknown>;

    const normalized = Array.isArray(parsed)
      ? parsed
      : Object.entries(parsed).map(([fieldId, value]) => ({
          fieldId,
          value,
        }));

    for (const item of normalized) {
      const itemRecord = item as Record<string, unknown>;
      const fieldId = typeof item.fieldId === "string" ? item.fieldId : "";
      const field = categoryFields.find((candidate) => candidate.id === fieldId);
      if (!field) continue;

      const value = typeof item.value === "string" ? item.value : String(item.value ?? "");
      if (!value.trim()) continue;

      suggestions.push({
        fieldId: field.id,
        label: field.label || field.placeholder || field.name || "Untitled field",
        value,
        source: "ai",
        confidence: inferAIConfidence(field, category),
        reason:
          typeof itemRecord.reason === "string"
            ? itemRecord.reason
            : `Generated from ${category} prompt using profile, resume and job context.`,
        needsReview: true,
        riskLevel: field.riskLevel,
      });
    }
  }

  return suggestions;
}

function buildRuleSuggestions(
  fields: FieldDescriptor[],
  profile: CandidateProfile,
  siteHistory?: SiteHistoryEntry,
) {
  const suggestions: FillSuggestion[] = [];
  const structuredProfile = profile.structuredProfile;
  const lockedFields = new Set(profile.lockedFields);

  for (const field of fields) {
    const { value, profileKey, source, reason } = resolveRuleValue(field, structuredProfile);
    if (!value) continue;

    const label = field.label || field.placeholder || field.name || "Untitled field";
    const wasEditedBefore =
      siteHistory?.manuallyEditedFieldLabels.some((edited) =>
        edited.toLowerCase() === label.toLowerCase(),
      ) ?? false;

    suggestions.push({
      fieldId: field.id,
      label,
      value: mapValueToFieldOption(field, value),
      source:
        source === "profile" && profileKey && lockedFields.has(profileKey)
          ? "manual"
          : source,
      confidence: wasEditedBefore
        ? "medium"
        : field.riskLevel === "high"
          ? "medium"
          : "high",
      reason: wasEditedBefore ? `${reason} Previously edited on this site.` : reason,
      needsReview: field.riskLevel === "high" || wasEditedBefore,
      riskLevel: field.riskLevel,
    });
  }

  return suggestions;
}

function resolveRuleValue(
  field: FieldDescriptor,
  structuredProfile: StructuredProfile,
): {
  value: string;
  profileKey: StructuredProfileKey | null;
  source: "profile" | "rules";
  reason: string;
} {
  const fieldText = normalizeFieldText(
    [field.label, field.placeholder, field.context, field.group, field.type].join(" "),
  );

  if (includesAny(fieldText, ["full name", "your name", "candidate name"])) {
    return makeProfileRule("fullName", structuredProfile.fullName, "Matched full name field.");
  }
  if (includesAny(fieldText, ["first name", "given name"])) {
    return makeStaticRule(
      extractNamePart(structuredProfile.fullName, "first"),
      "Derived first name from full name.",
    );
  }
  if (includesAny(fieldText, ["last name", "family name", "surname"])) {
    return makeStaticRule(
      extractNamePart(structuredProfile.fullName, "last"),
      "Derived last name from full name.",
    );
  }
  if (includesAny(fieldText, ["email", "e-mail"])) {
    return makeProfileRule("email", structuredProfile.email, "Matched email field.");
  }
  if (includesAny(fieldText, ["phone", "mobile", "cell"])) {
    return makeProfileRule("phone", structuredProfile.phone, "Matched phone field.");
  }
  if (includesAny(fieldText, ["linkedin"])) {
    return makeProfileRule("linkedin", structuredProfile.linkedin, "Matched LinkedIn field.");
  }
  if (includesAny(fieldText, ["github"])) {
    return makeProfileRule("github", structuredProfile.github, "Matched GitHub field.");
  }
  if (includesAny(fieldText, ["portfolio", "website", "personal site"])) {
    return makeProfileRule(
      "portfolio",
      structuredProfile.portfolio,
      "Matched portfolio field.",
    );
  }
  if (includesAny(fieldText, ["current role", "current title", "job title"])) {
    return makeProfileRule(
      "currentRole",
      structuredProfile.currentRole,
      "Matched current role field.",
    );
  }
  if (includesAny(fieldText, ["years of experience", "years experience"])) {
    return makeProfileRule(
      "yearsOfExperience",
      structuredProfile.yearsOfExperience,
      "Matched years of experience field.",
    );
  }
  if (includesAny(fieldText, ["salary expectation", "salary expected", "desired salary"])) {
    return makeProfileRule(
      "salaryExpectation",
      structuredProfile.salaryExpectation,
      "Matched salary expectation field.",
    );
  }
  if (includesAny(fieldText, ["notice period"])) {
    return makeProfileRule(
      "noticePeriod",
      structuredProfile.noticePeriod,
      "Matched notice period field.",
    );
  }
  if (includesAny(fieldText, ["highest degree", "degree"])) {
    return makeProfileRule(
      "highestDegree",
      structuredProfile.highestDegree,
      "Matched degree field.",
    );
  }
  if (includesAny(fieldText, ["university", "college", "school"])) {
    return makeProfileRule(
      "university",
      structuredProfile.university,
      "Matched university field.",
    );
  }
  if (includesAny(fieldText, ["english level", "english proficiency"])) {
    return makeProfileRule(
      "englishLevel",
      structuredProfile.englishLevel,
      "Matched English proficiency field.",
    );
  }
  if (includesAny(fieldText, ["city"])) {
    return makeProfileRule("city", structuredProfile.city, "Matched city field.");
  }
  if (includesAny(fieldText, ["state", "province", "region"])) {
    return makeProfileRule("state", structuredProfile.state, "Matched state field.");
  }
  if (includesAny(fieldText, ["country"])) {
    return makeProfileRule("country", structuredProfile.country, "Matched country field.");
  }
  if (includesAny(fieldText, ["zip", "postal code"])) {
    return makeProfileRule("zipCode", structuredProfile.zipCode, "Matched postal code field.");
  }

  if (isBinaryField(fieldText, field.type)) {
    const binaryValue = inferBinaryAnswer(fieldText);
    return makeStaticRule(binaryValue ?? "", "Applied deterministic binary rule.");
  }

  return makeStaticRule("", "");
}

function makeProfileRule(
  profileKey: StructuredProfileKey,
  value: string,
  reason: string,
) {
  return {
    value,
    profileKey,
    source: "profile" as const,
    reason,
  };
}

function makeStaticRule(value: string, reason: string) {
  return {
    value,
    profileKey: null,
    source: "rules" as const,
    reason,
  };
}

function categorizeField(field: FieldDescriptor): SuggestionCategory {
  const text = normalizeFieldText(
    [field.label, field.placeholder, field.context, field.group, field.type].join(" "),
  );

  if (includesAny(text, ["cover letter", "motivation", "why do you want", "why are you"])) {
    return "cover-letter";
  }
  if (
    includesAny(text, [
      "experience",
      "salary",
      "education",
      "role",
      "degree",
      "project",
      "stack",
      "skills",
    ])
  ) {
    return "professional";
  }
  if (includesAny(text, ["name", "email", "phone", "linkedin", "github", "portfolio"])) {
    return "identity";
  }
  return "short";
}

function buildCategoryPrompt(
  category: SuggestionCategory,
  fields: FieldDescriptor[],
  input: {
    profile: CandidateProfile;
    jobDescription: string;
    pageTitle: string;
    siteUrl: string;
    ats: string;
    customPrompt: string;
  },
) {
  const systemInstruction = getSystemInstruction(category);

  return `
    ${systemInstruction}

    Page title: ${input.pageTitle}
    Site URL: ${input.siteUrl}
    ATS: ${input.ats}

    Candidate raw sources:
    Resume:
    ${input.profile.rawSources.resume}

    LinkedIn: ${input.profile.rawSources.linkedin || "N/A"}
    GitHub: ${input.profile.rawSources.github || "N/A"}
    Portfolio: ${input.profile.rawSources.portfolio || "N/A"}
    Notes: ${input.profile.rawSources.notes || "N/A"}

    Structured profile:
    ${JSON.stringify(input.profile.structuredProfile, null, 2)}

    Locked manual fields:
    ${JSON.stringify(input.profile.lockedFields, null, 2)}

    Job description:
    ${input.jobDescription}

    Fields:
    ${JSON.stringify(
      fields.map((field) => ({
        fieldId: field.id,
        label: field.label,
        placeholder: field.placeholder,
        type: field.type,
        context: field.context,
        group: field.group,
        componentKind: field.componentKind,
        riskLevel: field.riskLevel,
        required: field.required,
        options: field.options ?? [],
      })),
      null,
      2,
    )}

    Output format:
    Return ONLY a JSON array.
    Each item must be:
    {
      "fieldId": "string",
      "value": "string",
      "reason": "short reason"
    }

    Rules:
    1. Never invent factual personal data if not present in the profile or raw sources.
    2. Respect select options when provided.
    3. Keep single-line fields concise.
    4. Leave unknown values as empty string.
    5. Do not include markdown.
    ${input.customPrompt ? `6. Additional user instructions:\n${input.customPrompt}` : ""}
  `;
}

function getSystemInstruction(category: SuggestionCategory) {
  if (category === "identity") {
    return "You fill identity and contact fields for job applications with maximum factual accuracy.";
  }
  if (category === "professional") {
    return "You fill professional background fields using resume evidence, keeping answers precise and non-inventive.";
  }
  if (category === "cover-letter") {
    return "You write tailored but concise application answers and cover letters grounded in the candidate profile and job description.";
  }
  return "You answer short application questions succinctly and safely.";
}

function inferAIConfidence(field: FieldDescriptor, category: SuggestionCategory) {
  if (field.riskLevel === "high") return "low" as const;
  if (category === "cover-letter") return "medium" as const;
  return "medium" as const;
}

function sortSuggestions(a: FillSuggestion, b: FillSuggestion) {
  const riskScore = { high: 0, medium: 1, low: 2 };
  const confidenceScore = { low: 0, medium: 1, high: 2 };

  if (riskScore[a.riskLevel] !== riskScore[b.riskLevel]) {
    return riskScore[a.riskLevel] - riskScore[b.riskLevel];
  }

  if (confidenceScore[a.confidence] !== confidenceScore[b.confidence]) {
    return confidenceScore[b.confidence] - confidenceScore[a.confidence];
  }

  return a.label.localeCompare(b.label);
}

function normalizeFieldText(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function includesAny(text: string, candidates: string[]) {
  return candidates.some((candidate) => text.includes(candidate));
}

function extractNamePart(fullName = "", part: "first" | "last") {
  const tokens = fullName.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "";
  return part === "first" ? tokens[0] : tokens.slice(1).join(" ") || tokens[0];
}

function isBinaryField(fieldText: string, fieldType: string) {
  return (
    fieldType === "checkbox" ||
    fieldType === "radio" ||
    includesAny(fieldText, [
      "authorized to work",
      "require sponsorship",
      "need sponsorship",
      "legally authorized",
      "work authorization",
      "visa sponsorship",
      "over 18",
      "terms",
      "privacy policy",
      "consent",
    ])
  );
}

function inferBinaryAnswer(fieldText: string) {
  if (
    includesAny(fieldText, [
      "require sponsorship",
      "need sponsorship",
      "visa sponsorship",
    ])
  ) {
    return "false";
  }

  if (
    includesAny(fieldText, [
      "authorized to work",
      "legally authorized",
      "work authorization",
      "over 18",
      "terms",
      "privacy policy",
      "consent",
    ])
  ) {
    return "true";
  }

  return null;
}

function mapValueToFieldOption(field: FieldDescriptor, value: string) {
  if (!field.options?.length) return value;

  const normalizedValue = normalizeFieldText(value);
  const matchedOption = field.options.find((option) => {
    const optionValue = normalizeFieldText(option.value);
    const optionText = normalizeFieldText(option.text);
    return (
      optionValue === normalizedValue ||
      optionText === normalizedValue ||
      optionText.includes(normalizedValue) ||
      normalizedValue.includes(optionText)
    );
  });

  return matchedOption?.value || matchedOption?.text || value;
}

async function handleGenerateProfile(
  payload?: GenerateProfilePayload,
): Promise<GenerateProfileResponse> {
  if (!payload) {
    return { success: false, error: "Missing profile payload." };
  }

  const { profile, settings } = payload;
  if (!profile.rawSources.resume.trim()) {
    return { success: false, error: "Resume is required to generate the profile." };
  }

  try {
    const genAI = new GoogleGenerativeAI(settings.apiKey);
    const profileModel = genAI.getGenerativeModel({
      model: settings.model || DEFAULT_MODEL,
    });

    const prompt = `
      You are an expert recruiting profile parser.
      Convert the candidate's raw sources into a structured job application profile.

      Raw sources:
      Resume:
      ${profile.rawSources.resume}

      LinkedIn:
      ${profile.rawSources.linkedin || "N/A"}

      GitHub:
      ${profile.rawSources.github || "N/A"}

      Portfolio:
      ${profile.rawSources.portfolio || "N/A"}

      Notes:
      ${profile.rawSources.notes || "N/A"}

      Existing structured profile:
      ${JSON.stringify(profile.structuredProfile, null, 2)}

      Locked manual fields:
      ${JSON.stringify(profile.lockedFields, null, 2)}

      Return ONLY a JSON object with these exact keys:
      ${JSON.stringify(PROFILE_KEYS, null, 2)}

      Rules:
      1. Output a JSON object whose keys are the same keys above.
      2. Use empty string when unknown.
      3. Never invent email, phone, salary, visa status or precise location facts.
      4. Preserve locked manual fields by returning their existing values unchanged.
      5. Prefer explicit evidence from resume or links.
      6. "yearsOfExperience" must stay short, like "5" or "3+".
      7. No markdown.
      ${settings.customPrompt ? `8. Additional user instructions:\n${settings.customPrompt}` : ""}
    `;

    const result = await profileModel.generateContent(prompt);
    const response = await result.response;
    const text = response.text().trim();
    const jsonMatch = text.match(/\{[\s\S]*\}/);

    if (!jsonMatch) {
      throw new Error("AI response did not contain a valid JSON object.");
    }

    const parsedProfile = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    const generatedProfile = PROFILE_KEYS.reduce<StructuredProfile>((acc, key) => {
      const nextValue = parsedProfile[key];
      acc[key] = typeof nextValue === "string" ? nextValue : String(nextValue ?? "");
      return acc;
    }, { ...profile.structuredProfile });

    return {
      success: true,
      profile: generatedProfile,
      generatedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error("Gemini profile generation error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown Gemini error",
    };
  }
}
