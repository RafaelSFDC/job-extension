export type StructuredProfile = {
  fullName: string;
  email: string;
  phone: string;
  linkedin: string;
  github: string;
  portfolio: string;
  city: string;
  state: string;
  country: string;
  zipCode: string;
  currentRole: string;
  yearsOfExperience: string;
  salaryExpectation: string;
  noticePeriod: string;
  highestDegree: string;
  university: string;
  englishLevel: string;
};

export type StructuredProfileKey = keyof StructuredProfile;

export type RawSources = {
  resume: string;
  linkedin: string;
  github: string;
  portfolio: string;
  notes: string;
};

export type CandidateProfile = {
  rawSources: RawSources;
  structuredProfile: StructuredProfile;
  lockedFields: StructuredProfileKey[];
  generatedAt: string | null;
  preferManualOverrides: boolean;
};

export type FillFieldOption = {
  value: string;
  text: string;
};

export type FieldDescriptor = {
  id: string;
  tagName: string;
  type: string;
  name: string;
  placeholder: string;
  label: string;
  required: boolean;
  context: string;
  group: string;
  componentKind: string;
  riskLevel: "low" | "medium" | "high";
  options?: FillFieldOption[];
  /**
   * Value already present in the field when the page was scanned. Lets the
   * background tell empty fields from filled ones, which is what separates
   * "fill what's missing" from "fill everything".
   */
  currentValue: string;
};

export type FillSuggestion = {
  fieldId: string;
  label: string;
  value: string;
  source: "manual" | "profile" | "rules" | "memory" | "ai";
  confidence: "high" | "medium" | "low";
  reason: string;
  needsReview: boolean;
  riskLevel: "low" | "medium" | "high";
};

/**
 * How much of the form to touch.
 *
 * - `memory` reuses answers already given here or on another application. No AI.
 * - `ai-empty` fills only what is blank, so anything already typed survives.
 * - `ai-full` answers every field, including the ones already filled.
 */
export type FillMode = "memory" | "ai-empty" | "ai-full";

export type SiteHistoryEntry = {
  key: string;
  domain: string;
  ats: string;
  lastRunAt: string;
  totalFieldsDetected: number;
  totalSuggestions: number;
  totalApplied: number;
  failedFieldLabels: string[];
  manuallyEditedFieldLabels: string[];
};

export type ExtensionSettings = {
  apiKey: string;
  model: string;
  customPrompt: string;
  provider?: AiProvider;
  baseUrl?: string;
};

export const AI_PROVIDERS = ["gemini", "openai", "ollama"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export const DEFAULT_AI_PROVIDER: AiProvider = "gemini";
export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434/v1";
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
export const DEFAULT_OLLAMA_MODEL = "llama3.2";

export type AppStorageState = {
  version: 1;
  settings: ExtensionSettings;
  profile: CandidateProfile;
  history: SiteHistoryEntry[];
};

export const DEFAULT_MODEL = "gemini-2.5-flash";

/**
 * Hard cap on scanned fields per frame and on the fields one analysis accepts.
 * Keeps a hostile or huge page from flooding messages, prompts and API budget.
 */
export const MAX_SCAN_FIELDS = 250;

/** Per-field caps applied before a field crosses the message boundary. */
export const MAX_FIELD_LABEL_LENGTH = 200;
export const MAX_FIELD_OPTIONS = 60;
export const MAX_OPTION_TEXT_LENGTH = 100;

export const SUPPORTED_MODEL_IDS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.5-pro",
] as const;

export const PROFILE_KEYS: StructuredProfileKey[] = [
  "fullName",
  "email",
  "phone",
  "linkedin",
  "github",
  "portfolio",
  "city",
  "state",
  "country",
  "zipCode",
  "currentRole",
  "yearsOfExperience",
  "salaryExpectation",
  "noticePeriod",
  "highestDegree",
  "university",
  "englishLevel",
];

export const DEFAULT_STRUCTURED_PROFILE: StructuredProfile = {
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
};

export const DEFAULT_APP_STATE: AppStorageState = {
  version: 1,
  settings: {
    apiKey: "",
    model: DEFAULT_MODEL,
    customPrompt: "",
    provider: DEFAULT_AI_PROVIDER,
    baseUrl: "",
  },
  profile: {
    rawSources: {
      resume: "",
      linkedin: "",
      github: "",
      portfolio: "",
      notes: "",
    },
    structuredProfile: DEFAULT_STRUCTURED_PROFILE,
    lockedFields: [],
    generatedAt: null,
    preferManualOverrides: true,
  },
  history: [],
};
