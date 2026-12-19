import { GoogleGenerativeAI } from "@google/generative-ai";
import {
  DEFAULT_MODEL,
  PROFILE_KEYS,
  type CandidateProfile,
  type FieldDescriptor,
  type FillMode,
  type FillSuggestion,
  type SiteHistoryEntry,
  type StructuredProfile,
  type StructuredProfileKey,
} from "../lib/types";
import {
  getGlobalAnswer,
  getSiteAnswer,
  rememberAnswer,
  normalizeFieldKey,
  type SiteRef,
} from "../lib/answers-db";
import { normalizeDomain } from "../lib/messaging";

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
  mode: FillMode;
};

type RememberAnswersRequest = {
  action?: string;
  payload?: RememberAnswersPayload;
};

/**
 * Values the user actually landed on the page with. Sent after a fill or after
 * a manual submission, and is the only source of truth worth learning from
 * because it reflects corrections made outside the extension.
 */
type RememberAnswersPayload = {
  siteUrl: string;
  ats: string;
  answers: Array<{
    label: string;
    value: string;
    riskLevel: "low" | "medium" | "high";
  }>;
};

type RememberAnswersResponse = {
  success: boolean;
  remembered: number;
  skipped: number;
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

const AI_REQUEST_TIMEOUT_MS = 60_000;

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
    request: FillFormRequest | GenerateProfileRequest | RememberAnswersRequest,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (
      response?: FillFormResponse | GenerateProfileResponse | RememberAnswersResponse,
    ) => void,
  ) => {
    if (request.action === "FILL_FORM") {
      handleFillForm((request as FillFormRequest).payload).then(sendResponse);
      return true;
    }

    if (request.action === "REMEMBER_ANSWERS") {
      handleRememberAnswers((request as RememberAnswersRequest).payload).then(
        sendResponse,
      );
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

  const {
    fields,
    jobDescription,
    pageTitle,
    siteUrl,
    ats,
    profile,
    settings,
    siteHistory,
    mode,
  } = payload;

  try {
    const site: SiteRef = { domain: normalizeDomain(siteUrl), ats };
    const targetFields = selectTargetFields(fields, mode);

    if (targetFields.length === 0) {
      return { success: true, suggestions: [] };
    }

    // Answer memory first: a value reused from a previous application is more
    // trustworthy than anything the model could produce now.
    const memorySuggestions = await buildMemorySuggestions(targetFields, site);

    const ruleSuggestions =
      mode === "memory" ? [] : buildRuleSuggestions(targetFields, profile, siteHistory);

    const resolvedIds = new Set(
      [...memorySuggestions, ...ruleSuggestions].map((suggestion) => suggestion.fieldId),
    );
    const unresolvedFields = targetFields.filter((field) => !resolvedIds.has(field.id));

    const aiSuggestions =
      mode === "memory" ||
      unresolvedFields.length === 0 ||
      !settings.apiKey.trim()
        ? []
        : await buildAISuggestions(unresolvedFields, {
            jobDescription,
            pageTitle,
            siteUrl,
            ats,
            profile,
            settings,
            mode,
          });

    const suggestions = [
      ...memorySuggestions,
      ...ruleSuggestions,
      ...aiSuggestions,
    ].sort(sortSuggestions);

    return { success: true, suggestions };
  } catch (error) {
    console.error("Autofill error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown autofill error",
    };
  }
}

/**
 * `memory` never calls the model. The other two narrow the field set first:
 * `ai-empty` leaves anything already typed untouched, `ai-full` keeps it all.
 */
function selectTargetFields(fields: FieldDescriptor[], mode: FillMode) {
  if (mode === "ai-full") return fields;
  return fields.filter((field) => !field.currentValue.trim());
}

/**
 * Resolves each field against the site it was used on, then against the global
 * layer learned anywhere. The global hit is what stops a candidate from
 * starting over on every new company.
 */
async function buildMemorySuggestions(
  fields: FieldDescriptor[],
  site: SiteRef,
): Promise<FillSuggestion[]> {
  const suggestions: FillSuggestion[] = [];

  for (const field of fields) {
    const label = field.label || field.placeholder || field.name;
    if (!label) continue;

    const fieldKey = normalizeFieldKey(label);
    if (!fieldKey) continue;

    const siteHit = await getSiteAnswer(site, fieldKey);
    const record = siteHit ?? (await getGlobalAnswer(fieldKey));
    if (!record?.value) continue;

    suggestions.push({
      fieldId: field.id,
      label,
      value: mapValueToFieldOption(field, record.value),
      source: "memory",
      confidence: "high",
      reason: siteHit
        ? `Reused your previous answer on ${site.domain}.`
        : `Reused an answer you gave on another application.`,
      needsReview: false,
      riskLevel: field.riskLevel,
    });
  }

  return suggestions;
}

async function handleRememberAnswers(
  payload?: RememberAnswersPayload,
): Promise<RememberAnswersResponse> {
  if (!payload) {
    return { success: false, remembered: 0, skipped: 0 };
  }

  const site: SiteRef = {
    domain: normalizeDomain(payload.siteUrl),
    ats: payload.ats,
  };

  let remembered = 0;
  let skipped = 0;

  for (const answer of payload.answers) {
    const stored = await rememberAnswer(
      {
        scope: "site",
        fieldKey: normalizeFieldKey(answer.label),
        label: answer.label,
        value: answer.value,
        riskLevel: answer.riskLevel,
        source: "observed",
      },
      site,
    );

    if (stored) remembered += 1;
    else skipped += 1;
  }

  return { success: true, remembered, skipped };
}

async function buildAISuggestions(
  fields: FieldDescriptor[],
  input: Omit<FillFormPayload, "fields" | "siteHistory">,
) {
  const { profile, settings, jobDescription, pageTitle, siteUrl, ats, mode } = input;

  const genAI = new GoogleGenerativeAI(settings.apiKey);
  const model = genAI.getGenerativeModel({
    model: settings.model || DEFAULT_MODEL,
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
    },
  });

  const categories = new Map<SuggestionCategory, FieldDescriptor[]>();
  for (const field of fields) {
    const category = categorizeField(field);
    categories.set(category, [...(categories.get(category) ?? []), field]);
  }

  const settledResults = await Promise.allSettled(
    Array.from(categories.entries()).map(async ([category, categoryFields]) => {
      const prompt = buildCategoryPrompt(category, categoryFields, {
        profile,
        jobDescription,
        pageTitle,
        siteUrl,
        ats,
        customPrompt: settings.customPrompt,
        mode,
      });

      const rawItems = await requestCategoryItems(model, prompt);

      return rawItems.flatMap((item) => {
        const fieldId = typeof item.fieldId === "string" ? item.fieldId : "";
        const field = categoryFields.find((candidate) => candidate.id === fieldId);
        if (!field) return [];

        const value = typeof item.value === "string" ? item.value : String(item.value ?? "");
        if (!value.trim()) return [];

        const suggestion: FillSuggestion = {
          fieldId: field.id,
          label: field.label || field.placeholder || field.name || "Untitled field",
          value,
          source: "ai",
          confidence: inferAIConfidence(field, category),
          reason:
            typeof item.reason === "string" && item.reason.trim()
              ? item.reason
              : `Generated from ${category} prompt using profile, resume and job context.`,
          needsReview: true,
          riskLevel: field.riskLevel,
        };
        return [suggestion];
      });
    }),
  );

  const suggestions: FillSuggestion[] = [];
  for (const result of settledResults) {
    if (result.status === "fulfilled") {
      suggestions.push(...result.value);
    } else {
      console.warn("AI category failed, continuing without it:", result.reason);
    }
  }

  return suggestions;
}

async function requestCategoryItems(
  model: ReturnType<GoogleGenerativeAI["getGenerativeModel"]>,
  prompt: string,
): Promise<Array<Record<string, unknown>>> {
  const result = await withTimeout(
    model.generateContent(prompt),
    AI_REQUEST_TIMEOUT_MS,
    "Gemini request timed out.",
  );
  const response = await result.response;
  return parseItemsFromText(response.text());
}

function parseItemsFromText(rawText: string): Array<Record<string, unknown>> {
  const candidates = [rawText.trim(), rawText.match(/\[[\s\S]*\]|\{[\s\S]*\}/)?.[0] ?? ""];
  const normalizedValue = (value: unknown): string =>
    typeof value === "string" ? value : String(value ?? "");

  for (const candidate of candidates) {
    if (!candidate) continue;

    try {
      const parsed: unknown = JSON.parse(candidate);

      if (Array.isArray(parsed)) {
        return parsed.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object",
        );
      }

      if (parsed && typeof parsed === "object") {
        const record = parsed as Record<string, unknown>;
        if (Array.isArray(record.suggestions)) {
          return record.suggestions.filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === "object",
          );
        }
        return Object.entries(record).map(([fieldId, value]) => ({
          fieldId,
          value: normalizedValue(value),
        }));
      }
    } catch {
      // Try the next candidate.
    }
  }

  return [];
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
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
    [field.label, field.placeholder, field.context, field.group].join(" "),
  );

  // Input types are definitive evidence - check them before label heuristics.
  if (field.type === "email") {
    return makeProfileRule("email", structuredProfile.email, "Matched by input type=email.");
  }
  if (field.type === "tel") {
    return makeProfileRule("phone", structuredProfile.phone, "Matched by input type=tel.");
  }
  if (field.type === "url" && matchesAny(fieldText, ["linkedin"])) {
    return makeProfileRule("linkedin", structuredProfile.linkedin, "Matched LinkedIn URL field.");
  }

  if (matchesAny(fieldText, ["first name", "given name", "forename"])) {
    return makeStaticRule(
      extractNamePart(structuredProfile.fullName, "first"),
      "Derived first name from full name.",
    );
  }
  if (matchesAny(fieldText, ["last name", "family name", "surname"])) {
    return makeStaticRule(
      extractNamePart(structuredProfile.fullName, "last"),
      "Derived last name from full name.",
    );
  }
  if (matchesAny(fieldText, ["full name", "your name", "candidate name", "complete name"])) {
    return makeProfileRule("fullName", structuredProfile.fullName, "Matched full name field.");
  }
  if (matchesAny(fieldText, ["email", "e-mail"])) {
    return makeProfileRule("email", structuredProfile.email, "Matched email field.");
  }
  if (matchesAny(fieldText, ["phone", "mobile", "cell phone", "telephone"])) {
    return makeProfileRule("phone", structuredProfile.phone, "Matched phone field.");
  }
  if (matchesAny(fieldText, ["linkedin"])) {
    return makeProfileRule("linkedin", structuredProfile.linkedin, "Matched LinkedIn field.");
  }
  if (matchesAny(fieldText, ["github", "git hub"])) {
    return makeProfileRule("github", structuredProfile.github, "Matched GitHub field.");
  }
  if (matchesAny(fieldText, ["portfolio", "website", "personal site", "personal url"])) {
    return makeProfileRule(
      "portfolio",
      structuredProfile.portfolio,
      "Matched portfolio field.",
    );
  }
  if (matchesAny(fieldText, ["current role", "current title", "current position", "job title"])) {
    return makeProfileRule(
      "currentRole",
      structuredProfile.currentRole,
      "Matched current role field.",
    );
  }
  if (matchesAny(fieldText, ["years of experience", "years experience", "years xp"])) {
    return makeProfileRule(
      "yearsOfExperience",
      structuredProfile.yearsOfExperience,
      "Matched years of experience field.",
    );
  }
  if (matchesAny(fieldText, ["salary expectation", "salary expected", "desired salary", "salary range", "salary requirement"])) {
    return makeProfileRule(
      "salaryExpectation",
      structuredProfile.salaryExpectation,
      "Matched salary expectation field.",
    );
  }
  if (matchesAny(fieldText, ["notice period"])) {
    return makeProfileRule(
      "noticePeriod",
      structuredProfile.noticePeriod,
      "Matched notice period field.",
    );
  }
  if (matchesAny(fieldText, ["highest degree", "degree", "education level"])) {
    return makeProfileRule(
      "highestDegree",
      structuredProfile.highestDegree,
      "Matched degree field.",
    );
  }
  if (matchesAny(fieldText, ["university", "college", "school", "institution"])) {
    return makeProfileRule(
      "university",
      structuredProfile.university,
      "Matched university field.",
    );
  }
  if (matchesAny(fieldText, ["english level", "english proficiency", "english fluency"])) {
    return makeProfileRule(
      "englishLevel",
      structuredProfile.englishLevel,
      "Matched English proficiency field.",
    );
  }
  if (matchesAny(fieldText, ["city", "town"])) {
    return makeProfileRule("city", structuredProfile.city, "Matched city field.");
  }
  if (matchesAny(fieldText, ["state", "province", "region"])) {
    return makeProfileRule("state", structuredProfile.state, "Matched state field.");
  }
  if (matchesAny(fieldText, ["country"])) {
    return makeProfileRule("country", structuredProfile.country, "Matched country field.");
  }
  if (matchesAny(fieldText, ["zip code", "zipcode", "postal code", "cep"])) {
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

const phraseRegexCache = new Map<string, RegExp>();

/**
 * Whole-word / whole-phrase matching. Prevents false positives such as
 * "capacity" matching "city" or "statement" matching "state".
 */
function matchesPhrase(haystack: string, phrase: string) {
  let regex = phraseRegexCache.get(phrase);
  if (!regex) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    regex = new RegExp(`(^|[^a-z0-9])${escaped}(s|es)?([^a-z0-9]|$)`);
    phraseRegexCache.set(phrase, regex);
  }
  return regex.test(haystack);
}

function matchesAny(text: string, phrases: string[]) {
  return phrases.some((phrase) => matchesPhrase(text, phrase));
}

function categorizeField(field: FieldDescriptor): SuggestionCategory {
  const text = normalizeFieldText(
    [field.label, field.placeholder, field.context, field.group].join(" "),
  );

  if (matchesAny(text, ["cover letter", "motivation", "why do you want", "why are you", "why this"])) {
    return "cover-letter";
  }
  if (
    matchesAny(text, [
      "experience",
      "salary",
      "education",
      "degree",
      "project",
      "stack",
      "skill",
      "notice",
      "role",
    ])
  ) {
    return "professional";
  }
  if (matchesAny(text, ["name", "email", "phone", "linkedin", "github", "portfolio", "website"])) {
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
    mode: FillMode;
  },
) {
  const systemInstruction = getSystemInstruction(category, input.mode);
  const resumeLimit = category === "identity" || category === "professional" ? 4000 : 14000;

  return `
    ${systemInstruction}

    Page title: ${input.pageTitle}
    Site URL: ${input.siteUrl}
    ATS: ${input.ats}

    Candidate raw sources:
    Resume:
    ${input.profile.rawSources.resume.slice(0, resumeLimit)}

    LinkedIn: ${input.profile.rawSources.linkedin || "N/A"}
    GitHub: ${input.profile.rawSources.github || "N/A"}
    Portfolio: ${input.profile.rawSources.portfolio || "N/A"}
    Notes: ${input.profile.rawSources.notes || "N/A"}

    Structured profile:
    ${JSON.stringify(input.profile.structuredProfile)}

    Locked manual fields:
    ${JSON.stringify(input.profile.lockedFields)}

    Job description:
    ${input.jobDescription.slice(0, category === "cover-letter" ? 12000 : 4000)}

    Fields:
    ${JSON.stringify(
      fields.map((field) => ({
        fieldId: field.id,
        label: field.label,
        placeholder: field.placeholder,
        type: field.type,
        componentKind: field.componentKind,
        required: field.required,
        group: field.group,
        options: field.options ?? [],
        currentValue: field.currentValue,
      })),
    )}

    Output format:
    Return ONLY a JSON array.
    Each item must be:
    {"fieldId": "string", "value": "string", "reason": "short reason"}

    Rules:
    1. Never invent factual personal data if not present in the profile or raw sources.
    2. Respect select/radio options when provided: use one exact option value.
    3. Keep single-line fields concise.
    4. Leave unknown values as empty string.
    5. Do not include markdown.
    6. Fields carry a "currentValue". ${
      input.mode === "ai-full"
        ? `This run completes the whole form, so answer every field. When currentValue is not empty, treat it as the candidate's own wording: keep their point, improve clarity and professionalism, and never contradict a fact they stated.`
        : `This run only touches blank fields, so every currentValue you receive is empty and you must answer all of them.`
    }
    ${input.customPrompt ? `7. Additional user instructions:\n${input.customPrompt}` : ""}
  `;
}

function getSystemInstruction(category: SuggestionCategory, mode: FillMode) {
  const fullForm =
    mode === "ai-full"
      ? " You complete every field of the form, including ones that already hold text."
      : " You only answer fields that are currently empty.";

  if (category === "identity") {
    return `You fill identity and contact fields for job applications with maximum factual accuracy.${fullForm}`;
  }
  if (category === "professional") {
    return `You fill professional background fields using resume evidence, keeping answers precise and non-inventive.${fullForm}`;
  }
  if (category === "cover-letter") {
    return `You write tailored but concise application answers and cover letters grounded in the candidate profile and job description.${fullForm}`;
  }
  return `You answer short application questions succinctly and safely.${fullForm}`;
}

function inferAIConfidence(field: FieldDescriptor, category: SuggestionCategory) {
  if (field.riskLevel === "high") return "low";
  if (category === "cover-letter") return "medium";
  return "medium";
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

function extractNamePart(fullName = "", part: "first" | "last") {
  const tokens = fullName.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "";
  return part === "first" ? tokens[0] : tokens.slice(1).join(" ") || tokens[0];
}

function isBinaryField(fieldText: string, fieldType: string) {
  return (
    fieldType === "checkbox" ||
    fieldType === "radio" ||
    matchesAny(fieldText, [
      "authorized to work",
      "require sponsorship",
      "need sponsorship",
      "legally authorized",
      "work authorization",
      "visa sponsorship",
      "over 18",
      "over eighteen",
      "terms",
      "privacy policy",
      "consent",
    ])
  );
}

function inferBinaryAnswer(fieldText: string) {
  if (
    matchesAny(fieldText, [
      "require sponsorship",
      "need sponsorship",
      "visa sponsorship",
    ])
  ) {
    return "false";
  }

  if (
    matchesAny(fieldText, [
      "authorized to work",
      "legally authorized",
      "work authorization",
      "over 18",
      "over eighteen",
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
  if (!normalizedValue) return value;

  const exactOption = field.options.find((option) => {
    const optionValue = normalizeFieldText(option.value);
    const optionText = normalizeFieldText(option.text);
    return (
      (Boolean(optionValue) && optionValue === normalizedValue) ||
      (Boolean(optionText) && optionText === normalizedValue)
    );
  });
  if (exactOption) return exactOption.value || exactOption.text;

  const fuzzyOption = field.options.find((option) => {
    const optionValue = normalizeFieldText(option.value);
    const optionText = normalizeFieldText(option.text);
    return (
      (Boolean(optionText) &&
        optionText.length >= 4 &&
        (optionText.includes(normalizedValue) || normalizedValue.includes(optionText))) ||
      (Boolean(optionValue) &&
        optionValue.length >= 4 &&
        (optionValue.includes(normalizedValue) || normalizedValue.includes(optionValue)))
    );
  });

  return fuzzyOption?.value || fuzzyOption?.text || value;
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
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
      },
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
      ${JSON.stringify(profile.structuredProfile)}

      Locked manual fields:
      ${JSON.stringify(profile.lockedFields)}

      Return ONLY a JSON object with these exact keys:
      ${JSON.stringify(PROFILE_KEYS)}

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

    const result = await withTimeout(
      profileModel.generateContent(prompt),
      AI_REQUEST_TIMEOUT_MS,
      "Gemini request timed out.",
    );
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
