import { useEffect, useState } from "react";
import { useForm, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import "./App.css";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "./components/ui/card";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Textarea } from "./components/ui/textarea";
import { Label } from "./components/ui/label";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "./components/ui/accordion";
import { Toaster } from "./components/ui/sonner";
import { toast } from "sonner";
import {
  BadgeCheck,
  CircleAlert,
  History,
  Loader2,
  Lock,
  Minimize2,
  ScanSearch,
  Settings,
  Sparkles,
  User,
  Wand2,
  Briefcase,
  GraduationCap,
  MapPin,
} from "lucide-react";
import { ModeToggle } from "./components/mode-toggle";
import { getStorageState, saveStorageState } from "./lib/storage";
import {
  DEFAULT_MODEL,
  PROFILE_KEYS,
  type AppStorageState,
  type CandidateProfile,
  type FieldDescriptor,
  type FillSuggestion,
  type SiteHistoryEntry,
  type StructuredProfile,
  type StructuredProfileKey,
} from "./lib/types";

const profileSchema = z.object({
  apiKey: z.string().optional(),
  model: z.string().default(DEFAULT_MODEL),
  customPrompt: z.string().optional(),
  preferManualOverrides: z.boolean().default(true),
  rawSources: z.object({
    resume: z.string().min(1, "Resume is required for autofill"),
    linkedin: z.string().default(""),
    github: z.string().default(""),
    portfolio: z.string().default(""),
    notes: z.string().default(""),
  }),
  structuredProfile: z.object({
    fullName: z.string().default(""),
    email: z.string().email("Invalid email").or(z.literal("")),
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

type ProfileFormValues = z.output<typeof profileSchema>;

type ScanFieldsResponse = {
  fields: FieldDescriptor[];
  jobDescription: string;
  pageTitle: string;
  siteUrl: string;
  ats: string;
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

type ReviewSuggestion = FillSuggestion & {
  accepted: boolean;
  editedValue: string;
  originalValue: string;
  applyStatus?: "applied" | "failed" | null;
};

type ReviewSummary = {
  pageTitle: string;
  siteUrl: string;
  ats: string;
  totalFieldsDetected: number;
};

function mapStateToFormValues(state: AppStorageState): ProfileFormValues {
  return {
    apiKey: state.settings.apiKey,
    model: state.settings.model || DEFAULT_MODEL,
    customPrompt: state.settings.customPrompt,
    preferManualOverrides: state.profile.preferManualOverrides,
    rawSources: state.profile.rawSources,
    structuredProfile: state.profile.structuredProfile,
  };
}

function buildCandidateProfile(
  values: ProfileFormValues,
  lockedFields: StructuredProfileKey[],
  generatedAt: string | null,
): CandidateProfile {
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

function buildStorageState(
  values: ProfileFormValues,
  lockedFields: StructuredProfileKey[],
  generatedAt: string | null,
  history: SiteHistoryEntry[],
): AppStorageState {
  return {
    version: 1,
    settings: {
      apiKey: values.apiKey || "",
      model: values.model || DEFAULT_MODEL,
      customPrompt: values.customPrompt || "",
    },
    profile: buildCandidateProfile(values, lockedFields, generatedAt),
    history,
  };
}

function getStructuredDirtyKeys(
  dirtyFields: Partial<Record<keyof ProfileFormValues, unknown>>,
): StructuredProfileKey[] {
  const dirtyStructured = dirtyFields.structuredProfile as
    | Partial<Record<StructuredProfileKey, boolean>>
    | undefined;
  return PROFILE_KEYS.filter((key) => Boolean(dirtyStructured?.[key]));
}

function getActiveTab() {
  return new Promise<chrome.tabs.Tab>((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      const activeTab = tabs[0];
      if (!activeTab?.id) {
        reject(new Error("No active tab found"));
        return;
      }
      resolve(activeTab);
    });
  });
}

function sendMessageToTab<TResponse>(tabId: number, message: unknown) {
  return new Promise<TResponse>((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response: TResponse) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function sendRuntimeMessage<TResponse>(message: unknown) {
  return new Promise<TResponse>((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response: TResponse) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function normalizeDomain(siteUrl: string) {
  try {
    return new URL(siteUrl).hostname;
  } catch {
    return "unknown";
  }
}

function makeHistoryKey(domain: string, ats: string) {
  return `${domain}::${ats}`;
}

function computeCompleteness(values: ProfileFormValues) {
  const profile = values.structuredProfile;
  const raw = values.rawSources;
  return [
    { label: "Contact", done: Boolean(profile.fullName && profile.email && profile.phone) },
    { label: "Links", done: Boolean(raw.linkedin || raw.github || raw.portfolio) },
    { label: "Location", done: Boolean(profile.city && profile.country) },
    {
      label: "Experience",
      done: Boolean(profile.currentRole && profile.yearsOfExperience && raw.resume),
    },
    { label: "Education", done: Boolean(profile.highestDegree || profile.university) },
    {
      label: "Preferences",
      done: Boolean(profile.englishLevel || profile.noticePeriod || profile.salaryExpectation),
    },
  ];
}

export default function App() {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [isGeneratingProfile, setIsGeneratingProfile] = useState(false);
  const [storageState, setStorageState] = useState<AppStorageState | null>(null);
  const [reviewSuggestions, setReviewSuggestions] = useState<ReviewSuggestion[]>([]);
  const [reviewSummary, setReviewSummary] = useState<ReviewSummary | null>(null);
  const [activeTab, setActiveTab] = useState<"fill" | "profile" | "settings">("fill");
  const isEmbedded = new URLSearchParams(window.location.search).get("embedded") === "1";

  const form = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema) as Resolver<ProfileFormValues>,
    defaultValues: mapStateToFormValues({
      version: 1,
      settings: {
        apiKey: "",
        model: DEFAULT_MODEL,
        customPrompt: "",
      },
      profile: {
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
        lockedFields: [],
        generatedAt: null,
        preferManualOverrides: true,
      },
      history: [],
    }),
  });

  const values = form.watch();
  const completeness = computeCompleteness(values);
  const completedSections = completeness.filter((item) => item.done).length;

  useEffect(() => {
    getStorageState().then((state) => {
      setStorageState(state);
      form.reset(mapStateToFormValues(state));
    });
  }, [form]);

  const saveCurrentState = async (
    nextValues: ProfileFormValues,
    nextLockedFields: StructuredProfileKey[],
    generatedAt: string | null,
    nextHistory?: SiteHistoryEntry[],
  ) => {
    const stateToSave = buildStorageState(
      nextValues,
      nextLockedFields,
      generatedAt,
      nextHistory ?? storageState?.history ?? [],
    );
    await saveStorageState(stateToSave);
    setStorageState(stateToSave);
  };

  const onSave = async (data: ProfileFormValues) => {
    try {
      const dirtyKeys = getStructuredDirtyKeys(
        form.formState.dirtyFields as Partial<Record<keyof ProfileFormValues, unknown>>,
      );
      const currentLocked = new Set(storageState?.profile.lockedFields ?? []);
      const nextLockedFields = data.preferManualOverrides
        ? [...new Set([...currentLocked, ...dirtyKeys])]
        : [];

      const normalizedValues: ProfileFormValues = {
        ...data,
        structuredProfile: {
          ...data.structuredProfile,
          linkedin: data.structuredProfile.linkedin || data.rawSources.linkedin,
          github: data.structuredProfile.github || data.rawSources.github,
          portfolio: data.structuredProfile.portfolio || data.rawSources.portfolio,
        },
      };

      await saveCurrentState(
        normalizedValues,
        nextLockedFields,
        storageState?.profile.generatedAt ?? null,
      );
      form.reset(normalizedValues);
      toast.success("Profile and settings saved.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save profile.");
    }
  };

  const handleAnalyze = async () => {
    const currentValues = form.getValues();
    const hasApiKey = Boolean(currentValues.apiKey?.trim());
    if (!hasApiKey) {
      toast.info("No Gemini API key set. Only deterministic profile rules will run.");
    } else if (!currentValues.rawSources.resume.trim()) {
      toast.info("Resume is empty, AI suggestions will have limited context.");
    }

    setIsAnalyzing(true);
    try {
      const tab = await getActiveTab();
      const scanResponse = await sendMessageToTab<ScanFieldsResponse>(tab.id!, {
        action: "SCAN_FOR_FIELDS",
      });

      if (!scanResponse?.fields?.length) {
        toast.error("No form fields detected on this page.");
        return;
      }

      const domain = normalizeDomain(scanResponse.siteUrl);
      const siteHistory = storageState?.history.find(
        (entry) => entry.key === makeHistoryKey(domain, scanResponse.ats),
      );

      const response = await sendRuntimeMessage<FillFormResponse>({
        action: "FILL_FORM",
        payload: {
          fields: scanResponse.fields,
          jobDescription: scanResponse.jobDescription,
          pageTitle: scanResponse.pageTitle,
          siteUrl: scanResponse.siteUrl,
          ats: scanResponse.ats,
          profile: buildCandidateProfile(
            currentValues,
            storageState?.profile.lockedFields ?? [],
            storageState?.profile.generatedAt ?? null,
          ),
          settings: {
            apiKey: currentValues.apiKey || "",
            model: currentValues.model || DEFAULT_MODEL,
            customPrompt: currentValues.customPrompt || "",
          },
          siteHistory,
        },
      });

      if (!response.success || !response.suggestions) {
        throw new Error(response.error || "Failed to analyze the form.");
      }

      setReviewSummary({
        pageTitle: scanResponse.pageTitle,
        siteUrl: scanResponse.siteUrl,
        ats: scanResponse.ats,
        totalFieldsDetected: scanResponse.fields.length,
      });

      setReviewSuggestions(
        response.suggestions.map((suggestion) => ({
          ...suggestion,
          accepted: !suggestion.needsReview,
          editedValue: suggestion.value,
          originalValue: suggestion.value,
        })),
      );

      toast.success("Review suggestions are ready.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to analyze form.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleApplySuggestions = async (mode: "approved" | "high-confidence") => {
    if (!reviewSuggestions.length || !reviewSummary) {
      toast.error("Run analysis first.");
      return;
    }

      setIsApplying(true);
      try {
        const tab = await getActiveTab();
        const filtered = reviewSuggestions.filter((suggestion) => {
          if (mode === "high-confidence") {
            return suggestion.accepted && suggestion.confidence === "high";
          }
          return suggestion.accepted;
        });

        if (!filtered.length) {
          toast.error("No suggestions selected for filling.");
          return;
        }

        const results = await Promise.all(
          filtered.map(async (suggestion) => {
            const response = await sendMessageToTab<{ success: boolean }>(tab.id!, {
              action: "SET_FIELD_VALUE",
              payload: {
                fieldId: suggestion.fieldId,
                value: suggestion.editedValue,
              },
            });
            return { suggestion, success: Boolean(response?.success) };
          }),
        );

        setReviewSuggestions((current) =>
          current.map((suggestion) => {
            const result = results.find(
              (item) => item.suggestion.fieldId === suggestion.fieldId,
            );
            if (!result) return suggestion;
            return { ...suggestion, applyStatus: result.success ? "applied" : "failed" };
          }),
        );

        const appliedCount = results.filter((result) => result.success).length;
        const failedCount = results.length - appliedCount;
        const failedFieldLabels = results
          .filter((result) => !result.success)
          .map((result) => result.suggestion.label);
        const manuallyEditedFieldLabels = filtered
          .filter((suggestion) => suggestion.editedValue !== suggestion.originalValue)
          .map((suggestion) => suggestion.label);

      const domain = normalizeDomain(reviewSummary.siteUrl);
      const entry: SiteHistoryEntry = {
        key: makeHistoryKey(domain, reviewSummary.ats),
        domain,
        ats: reviewSummary.ats,
        lastRunAt: new Date().toISOString(),
        totalFieldsDetected: reviewSummary.totalFieldsDetected,
        totalSuggestions: reviewSuggestions.length,
        totalApplied: appliedCount,
        failedFieldLabels,
        manuallyEditedFieldLabels,
      };

      const nextHistory = [
        entry,
        ...(storageState?.history ?? []).filter((item) => item.key !== entry.key),
      ].slice(0, 12);

      await saveCurrentState(
        form.getValues(),
        storageState?.profile.lockedFields ?? [],
        storageState?.profile.generatedAt ?? null,
        nextHistory,
      );

      if (failedCount > 0) {
        toast.warning(`Applied ${appliedCount}, failed ${failedCount}.`);
      } else {
        toast.success(`Applied ${appliedCount} suggestions.`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to apply suggestions.");
    } finally {
      setIsApplying(false);
    }
  };

  const handleGenerateProfile = async () => {
    const currentValues = form.getValues();
    if (!currentValues.apiKey) {
      toast.error("Please enter your Gemini API Key in Settings.");
      setActiveTab("settings");
      return;
    }
    if (!currentValues.rawSources.resume.trim()) {
      toast.error("Please paste your resume before generating the profile.");
      return;
    }

    setIsGeneratingProfile(true);
    try {
      const response = await sendRuntimeMessage<GenerateProfileResponse>({
        action: "GENERATE_PROFILE",
        payload: {
          profile: buildCandidateProfile(
            currentValues,
            storageState?.profile.lockedFields ?? [],
            storageState?.profile.generatedAt ?? null,
          ),
          settings: {
            apiKey: currentValues.apiKey || "",
            model: currentValues.model || DEFAULT_MODEL,
            customPrompt: currentValues.customPrompt || "",
          },
        },
      });

      if (!response.success || !response.profile) {
        throw new Error(response.error || "Failed to generate profile.");
      }

      const lockedFields = storageState?.profile.lockedFields ?? [];
      const lockedSet = new Set(lockedFields);
      const nextStructuredProfile = PROFILE_KEYS.reduce<StructuredProfile>(
        (acc, key) => {
          if (currentValues.preferManualOverrides && lockedSet.has(key)) {
            acc[key] = currentValues.structuredProfile[key];
          } else {
            acc[key] = response.profile?.[key] ?? currentValues.structuredProfile[key];
          }
          return acc;
        },
        { ...currentValues.structuredProfile },
      );

      const nextValues: ProfileFormValues = {
        ...currentValues,
        structuredProfile: nextStructuredProfile,
      };

      form.reset(nextValues);
      await saveCurrentState(
        nextValues,
        lockedFields,
        response.generatedAt ?? new Date().toISOString(),
      );
      toast.success("Profile generated from CV and links.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to generate profile.");
    } finally {
      setIsGeneratingProfile(false);
    }
  };

  const updateReviewSuggestion = (
    fieldId: string,
    patch: Partial<Pick<ReviewSuggestion, "accepted" | "editedValue">>,
  ) => {
    setReviewSuggestions((current) =>
      current.map((suggestion) =>
        suggestion.fieldId === fieldId ? { ...suggestion, ...patch } : suggestion,
      ),
    );
  };

  const highlightFieldOnPage = async (fieldId: string) => {
    if (!reviewSummary) return;
    try {
      const tab = await getActiveTab();
      await sendMessageToTab(tab.id!, {
        action: "HIGHLIGHT_FIELD",
        payload: { fieldId },
      });
    } catch {
      // Highlighting is best-effort; ignore failures.
    }
  };

  const handleUnlockOverrides = async () => {
    if (!storageState) return;
    await saveCurrentState(form.getValues(), [], storageState.profile.generatedAt ?? null);
    toast.success("Manual locks cleared.");
  };

  const handleMinimize = () => {
    window.parent.postMessage(
      {
        source: "job-extension-ui",
        type: "MINIMIZE_WIDGET",
      },
      "*",
    );
  };

  const latestHistory = storageState?.history[0];

  return (
    <div
      className={`bg-background text-foreground ${
        isEmbedded
          ? "h-full min-h-full rounded-[24px] border border-border/60 shadow-2xl"
          : "w-[420px] min-h-[620px]"
      }`}
    >
      <div className="flex items-center justify-between border-b border-border/60 px-4 py-4">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <Wand2 className="h-5 w-5 text-primary" />
            AI Job Autofill
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Analyze, review and fill job forms with a local-first candidate profile.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ModeToggle />
          {isEmbedded && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleMinimize}
              className="h-8 w-8 rounded-full"
            >
              <Minimize2 className="h-4 w-4" />
              <span className="sr-only">Minimize widget</span>
            </Button>
          )}
        </div>
      </div>

      <form onSubmit={form.handleSubmit(onSave)} className="p-4">
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as typeof activeTab)}
          className="w-full"
        >
          <TabsList className="mb-4 grid w-full grid-cols-3">
            <TabsTrigger value="fill">Fill</TabsTrigger>
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>

          <TabsContent value="fill" className="space-y-4">
            <Card className="border-border/70">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ScanSearch className="h-4 w-4" />
                  Review Before Fill
                </CardTitle>
                <CardDescription>
                  Analyze the current application page, review suggestions, then apply
                  only what you approve.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                    <p className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                      Profile completeness
                    </p>
                    <p className="mt-2 text-2xl font-semibold">
                      {completedSections}/{completeness.length}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Better completeness means better deterministic fills.
                    </p>
                  </div>
                  <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                    <p className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                      Last site memory
                    </p>
                    <p className="mt-2 text-sm font-semibold">
                      {latestHistory ? latestHistory.domain : "No runs yet"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {latestHistory
                        ? `${latestHistory.totalApplied} applied on ${latestHistory.ats}`
                        : "Site history will appear after the first reviewed fill."}
                    </p>
                  </div>
                </div>

                <div className="flex gap-2">
                  <Button
                    type="button"
                    onClick={() => void handleAnalyze()}
                    disabled={isAnalyzing}
                    className="flex-1"
                  >
                    {isAnalyzing ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Analyzing...
                      </>
                    ) : (
                      <>
                        <ScanSearch className="mr-2 h-4 w-4" />
                        Analyze Current Form
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setActiveTab("profile")}
                  >
                    Improve Profile
                  </Button>
                </div>

                {reviewSummary && (
                  <div className="rounded-xl border border-border/70 bg-card p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold">{reviewSummary.pageTitle}</p>
                        <p className="text-xs text-muted-foreground">
                          {normalizeDomain(reviewSummary.siteUrl)} • {reviewSummary.ats}
                        </p>
                      </div>
                      <div className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                        {reviewSummary.totalFieldsDetected} fields detected
                      </div>
                    </div>
                  </div>
                )}

                {reviewSuggestions.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      {(() => {
                        const approvedCount = reviewSuggestions.filter((s) => s.accepted).length;
                        const highConfidenceCount = reviewSuggestions.filter(
                          (s) => s.accepted && s.confidence === "high",
                        ).length;

                        return (
                          <>
                            <Button
                              type="button"
                              onClick={() => void handleApplySuggestions("approved")}
                              disabled={isApplying || approvedCount === 0}
                            >
                              {isApplying ? (
                                <>
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                  Applying...
                                </>
                              ) : (
                                `Fill Approved (${approvedCount})`
                              )}
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => void handleApplySuggestions("high-confidence")}
                              disabled={isApplying || highConfidenceCount === 0}
                            >
                              Fill High Confidence ({highConfidenceCount})
                            </Button>
                          </>
                        );
                      })()}
                    </div>

                    <div className="custom-scrollbar max-h-[360px] space-y-3 overflow-y-auto pr-1">
                      {reviewSuggestions.map((suggestion) => {
                        const isLong = suggestion.editedValue.length > 120;

                        return (
                          <div
                            key={suggestion.fieldId}
                            className="rounded-xl border border-border/70 bg-card p-3 transition-colors focus-within:border-primary/60"
                          >
                            <div className="mb-2 flex items-start justify-between gap-3">
                              <div>
                                <p className="text-sm font-semibold">{suggestion.label}</p>
                                <p className="text-[11px] text-muted-foreground">
                                  {suggestion.reason}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  updateReviewSuggestion(suggestion.fieldId, {
                                    accepted: !suggestion.accepted,
                                  })
                                }
                                className={`rounded-full px-3 py-1 text-xs font-medium ${
                                  suggestion.accepted
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-muted text-muted-foreground"
                                }`}
                              >
                                {suggestion.accepted ? "Accepted" : "Ignored"}
                              </button>
                            </div>

                            <div className="mb-3 flex flex-wrap gap-2 text-[11px]">
                              <span className="rounded-full bg-muted px-2 py-1">
                                source: {suggestion.source}
                              </span>
                              <span className="rounded-full bg-muted px-2 py-1">
                                confidence: {suggestion.confidence}
                              </span>
                              <span className="rounded-full bg-muted px-2 py-1">
                                risk: {suggestion.riskLevel}
                              </span>
                              {suggestion.applyStatus === "applied" && (
                                <span className="rounded-full bg-emerald-500/15 px-2 py-1 font-medium text-emerald-600 dark:text-emerald-400">
                                  filled
                                </span>
                              )}
                              {suggestion.applyStatus === "failed" && (
                                <span className="rounded-full bg-red-500/15 px-2 py-1 font-medium text-red-600 dark:text-red-400">
                                  failed
                                </span>
                              )}
                            </div>

                            {isLong ? (
                              <Textarea
                                value={suggestion.editedValue}
                                onChange={(event) =>
                                  updateReviewSuggestion(suggestion.fieldId, {
                                    editedValue: event.target.value,
                                  })
                                }
                                onFocus={() => void highlightFieldOnPage(suggestion.fieldId)}
                                className="min-h-[110px] text-xs"
                              />
                            ) : (
                              <Input
                                value={suggestion.editedValue}
                                onChange={(event) =>
                                  updateReviewSuggestion(suggestion.fieldId, {
                                    editedValue: event.target.value,
                                  })
                                }
                                onFocus={() => void highlightFieldOnPage(suggestion.fieldId)}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="profile" className="space-y-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <User className="w-4 h-4" />
                  Candidate Profile
                </CardTitle>
                <CardDescription>
                  CV and links power the profile. Structured fields refine and override it.
                </CardDescription>
              </CardHeader>
              <CardContent
                className={`custom-scrollbar space-y-4 overflow-y-auto pr-2 ${
                  isEmbedded ? "max-h-[500px]" : "max-h-[450px]"
                }`}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  {completeness.map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border border-border/60 bg-muted/30 p-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium">{item.label}</span>
                        {item.done ? (
                          <BadgeCheck className="h-4 w-4 text-primary" />
                        ) : (
                          <CircleAlert className="h-4 w-4 text-muted-foreground" />
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-border/60 bg-muted/30 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold">Manual overrides</p>
                      <p className="text-xs text-muted-foreground">
                        Locked fields keep your manual edits during profile regeneration.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        form.setValue("preferManualOverrides", !values.preferManualOverrides)
                      }
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        values.preferManualOverrides
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {values.preferManualOverrides ? "Enabled" : "Disabled"}
                    </button>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {storageState?.profile.lockedFields.length ?? 0} locked fields
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => void handleUnlockOverrides()}
                      className="h-8 px-2"
                    >
                      <Lock className="mr-2 h-3 w-3" />
                      Unlock all
                    </Button>
                  </div>
                </div>

                <Accordion type="single" collapsible className="w-full">
                  <AccordionItem value="sources">
                    <AccordionTrigger className="text-xs font-semibold hover:no-underline">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-3 h-3" /> Onboarding Sources
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3 pt-1 px-1">
                      <div className="grid gap-2">
                        <Label className="text-[10px]">Resume</Label>
                        <Textarea
                          {...form.register("rawSources.resume")}
                          placeholder="Paste the full CV text here..."
                          className="min-h-[140px] text-xs"
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">LinkedIn URL</Label>
                        <Input
                          {...form.register("rawSources.linkedin")}
                          placeholder="linkedin.com/in/..."
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">GitHub URL</Label>
                        <Input
                          {...form.register("rawSources.github")}
                          placeholder="github.com/..."
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Portfolio URL</Label>
                        <Input
                          {...form.register("rawSources.portfolio")}
                          placeholder="portfolio.dev"
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Notes</Label>
                        <Textarea
                          {...form.register("rawSources.notes")}
                          placeholder="Extra context, availability, preferred markets..."
                          className="min-h-[70px] text-xs"
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          className="flex-1"
                          onClick={() => void handleGenerateProfile()}
                          disabled={isGeneratingProfile}
                        >
                          {isGeneratingProfile ? (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              Generating...
                            </>
                          ) : (
                            <>
                              <Sparkles className="mr-2 h-4 w-4" />
                              Generate Profile
                            </>
                          )}
                        </Button>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Generated at:{" "}
                        {storageState?.profile.generatedAt
                          ? new Date(storageState.profile.generatedAt).toLocaleString()
                          : "Never"}
                      </p>
                    </AccordionContent>
                  </AccordionItem>

                  <AccordionItem value="basics">
                    <AccordionTrigger className="text-xs font-semibold hover:no-underline">
                      <div className="flex items-center gap-2">
                        <User className="w-3 h-3" /> Identity & Contact
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3 pt-1 px-1">
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Full Name</Label>
                        <Input {...form.register("structuredProfile.fullName")} />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="grid gap-1">
                          <Label className="text-[10px]">Email</Label>
                          <Input {...form.register("structuredProfile.email")} />
                        </div>
                        <div className="grid gap-1">
                          <Label className="text-[10px]">Phone</Label>
                          <Input {...form.register("structuredProfile.phone")} />
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>

                  <AccordionItem value="socials">
                    <AccordionTrigger className="text-xs font-semibold hover:no-underline">
                      <div className="flex items-center gap-2">
                        <Settings className="w-3 h-3" /> Public Links
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3 pt-1 px-1">
                      <div className="grid gap-1">
                        <Label className="text-[10px]">LinkedIn</Label>
                        <Input {...form.register("structuredProfile.linkedin")} />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">GitHub</Label>
                        <Input {...form.register("structuredProfile.github")} />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Portfolio</Label>
                        <Input {...form.register("structuredProfile.portfolio")} />
                      </div>
                    </AccordionContent>
                  </AccordionItem>

                  <AccordionItem value="location">
                    <AccordionTrigger className="text-xs font-semibold hover:no-underline">
                      <div className="flex items-center gap-2">
                        <MapPin className="w-3 h-3" /> Location
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="grid grid-cols-2 gap-3 pt-1 px-1">
                      <div className="grid gap-1">
                        <Label className="text-[10px]">City</Label>
                        <Input {...form.register("structuredProfile.city")} />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">State</Label>
                        <Input {...form.register("structuredProfile.state")} />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Country</Label>
                        <Input {...form.register("structuredProfile.country")} />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Zip Code</Label>
                        <Input {...form.register("structuredProfile.zipCode")} />
                      </div>
                    </AccordionContent>
                  </AccordionItem>

                  <AccordionItem value="professional">
                    <AccordionTrigger className="text-xs font-semibold hover:no-underline">
                      <div className="flex items-center gap-2">
                        <Briefcase className="w-3 h-3" /> Professional
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3 pt-1 px-1">
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Current Role</Label>
                        <Input {...form.register("structuredProfile.currentRole")} />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="grid gap-1">
                          <Label className="text-[10px]">Years Exp.</Label>
                          <Input {...form.register("structuredProfile.yearsOfExperience")} />
                        </div>
                        <div className="grid gap-1">
                          <Label className="text-[10px]">Notice Period</Label>
                          <Input {...form.register("structuredProfile.noticePeriod")} />
                        </div>
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Salary Expectation</Label>
                        <Input {...form.register("structuredProfile.salaryExpectation")} />
                      </div>
                    </AccordionContent>
                  </AccordionItem>

                  <AccordionItem value="education">
                    <AccordionTrigger className="text-xs font-semibold hover:no-underline">
                      <div className="flex items-center gap-2">
                        <GraduationCap className="w-3 h-3" /> Education
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3 pt-1 px-1">
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Highest Degree</Label>
                        <Input {...form.register("structuredProfile.highestDegree")} />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">University</Label>
                        <Input {...form.register("structuredProfile.university")} />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">English Level</Label>
                        <Input {...form.register("structuredProfile.englishLevel")} />
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>

                <Button type="submit" className="w-full sticky bottom-0 shadow-lg mt-2">
                  Save Profile
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <History className="w-4 h-4" />
                  Local Site Memory
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(storageState?.history ?? []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No local history yet. Review and apply a form once to start building
                    site memory.
                  </p>
                ) : (
                  storageState?.history.slice(0, 4).map((entry) => (
                    <div
                      key={entry.key}
                      className="rounded-xl border border-border/60 bg-muted/30 p-3 text-xs"
                    >
                      <p className="font-semibold">
                        {entry.domain} • {entry.ats}
                      </p>
                      <p className="text-muted-foreground">
                        {entry.totalApplied}/{entry.totalSuggestions} applied
                      </p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="settings">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <Settings className="w-4 h-4" />
                  AI Settings
                </CardTitle>
                <CardDescription>
                  All data stays local except requests sent to the configured Gemini
                  model.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-2">
                  <Label htmlFor="api-key">Gemini API Key</Label>
                  <Input
                    id="api-key"
                    type="password"
                    placeholder="Enter your API key"
                    {...form.register("apiKey")}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="model-select">AI Model</Label>
                  <select
                    id="model-select"
                    {...form.register("model")}
                    className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="gemini-2.5-flash">
                      Gemini 2.5 Flash (Recommended)
                    </option>
                    <option value="gemini-2.5-flash-lite">
                      Gemini 2.5 Flash-Lite (Cheapest)
                    </option>
                    <option value="gemini-2.5-pro">
                      Gemini 2.5 Pro (Best quality)
                    </option>
                  </select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="custom-prompt">Custom Instructions</Label>
                  <Textarea
                    id="custom-prompt"
                    placeholder="e.g. keep answers concise and avoid generic claims."
                    {...form.register("customPrompt")}
                    className="min-h-[100px] text-xs"
                  />
                </div>
                <Button type="submit" className="w-full">
                  Save Settings
                </Button>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </form>
      <Toaster position="bottom-center" richColors />
    </div>
  );
}
