import { useCallback, useEffect, useMemo, useState } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";

import {
  applyFieldValue,
  getActiveTab,
  getTab,
  highlightFieldOnPage,
  normalizeDomain,
  rememberAnswers,
  scanTabPage,
  sendRuntimeMessage,
  type FillFormResponse,
  type GenerateProfileResponse,
} from "@/lib/messaging";
import {
  buildCandidateProfile,
  mapStateToFormValues,
  type ProfileFormValues,
} from "@/lib/profile-schema";
import { getStorageState, saveStorageState } from "@/lib/storage";
import {
  DEFAULT_MODEL,
  PROFILE_KEYS,
  type AppStorageState,
  type FillMode,
  type FillSuggestion,
  type SiteHistoryEntry,
  type StructuredProfile,
  type StructuredProfileKey,
} from "@/lib/types";
import { toast } from "@/components/ui/toast";

export type ReviewSuggestion = FillSuggestion & {
  accepted: boolean;
  editedValue: string;
  originalValue: string;
  applyStatus: "applied" | "failed" | null;
};

export type ReviewSummary = {
  pageTitle: string;
  siteUrl: string;
  ats: string;
  totalFieldsDetected: number;
  /** The tab that was analyzed; apply/highlight must target it, not "whatever is active now". */
  tabId: number;
};

function toErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function pageIdentity(url?: string) {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    // Ignore query/hash and a trailing slash so cosmetic URL differences do
    // not block a legitimate apply.
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.origin}${path}`;
  } catch {
    return url;
  }
}

function collectDirtyProfileKeys(
  dirtyFields: Partial<Record<keyof ProfileFormValues, unknown>>,
): StructuredProfileKey[] {
  const dirtyStructured = dirtyFields.structuredProfile as
    | Partial<Record<StructuredProfileKey, boolean>>
    | undefined;

  return PROFILE_KEYS.filter((key) => Boolean(dirtyStructured?.[key]));
}

export function useAutofillFlow<TFieldValues extends FieldValues>(form: UseFormReturn<TFieldValues>) {
  const [storageState, setStorageState] = useState<AppStorageState | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [isGeneratingProfile, setIsGeneratingProfile] = useState(false);
  const [reviewSuggestions, setReviewSuggestions] = useState<ReviewSuggestion[]>([]);
  const [reviewSummary, setReviewSummary] = useState<ReviewSummary | null>(null);
  useEffect(() => {
    let cancelled = false;

    getStorageState()
      .then((state) => {
        if (cancelled) return;
        setStorageState(state);
        form.reset(mapStateToFormValues(state) as unknown as TFieldValues);
        setIsHydrated(true);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        toast.add({
          title: toErrorMessage(error, "Failed to load your saved settings."),
          type: "error",
        });
        // Unblock the UI instead of leaving it on skeletons forever.
        setIsHydrated(true);
      });

    return () => {
      cancelled = true;
    };
  }, [form]);

  const persist = useCallback(
    async (
      values: ProfileFormValues,
      lockedFields: StructuredProfileKey[],
      generatedAt: string | null,
      history: SiteHistoryEntry[],
    ) => {
      if (!storageState) {
        throw new Error(
          "Your saved settings could not be loaded. Reload the page and try again.",
        );
      }

      const nextState: AppStorageState = {
        version: 1,
        settings: {
          apiKey: values.apiKey || "",
          model: values.model || DEFAULT_MODEL,
          customPrompt: values.customPrompt || "",
        },
        profile: buildCandidateProfile(values, lockedFields, generatedAt),
        history,
      };

      await saveStorageState(nextState);
      setStorageState(nextState);
    },
    [storageState],
  );

  const saveProfile = useCallback(
    async (values: ProfileFormValues) => {
      try {
        const dirtyKeys = collectDirtyProfileKeys(
          form.formState.dirtyFields as Partial<Record<keyof ProfileFormValues, unknown>>,
        );
        const currentLocked = storageState?.profile.lockedFields ?? [];
        const lockedFields = values.preferManualOverrides
          ? [...new Set([...currentLocked, ...dirtyKeys])]
          : [];

        const normalizedValues: ProfileFormValues = {
          ...values,
          structuredProfile: {
            ...values.structuredProfile,
            linkedin: values.structuredProfile.linkedin || values.rawSources.linkedin,
            github: values.structuredProfile.github || values.rawSources.github,
            portfolio: values.structuredProfile.portfolio || values.rawSources.portfolio,
          },
        };

        await persist(
          normalizedValues,
          lockedFields,
          storageState?.profile.generatedAt ?? null,
          storageState?.history ?? [],
        );
        form.reset(normalizedValues as unknown as TFieldValues);
        toast.add({ title: "Profile and settings saved.", type: "success" });
      } catch (error) {
        toast.add({
          title: toErrorMessage(error, "Failed to save profile."),
          type: "error",
        });
      }
    },
    [form, persist, storageState],
  );

  const analyzeCurrentForm = useCallback(
    async (mode: FillMode) => {
      const currentValues = form.getValues() as unknown as ProfileFormValues;
      const hasApiKey = Boolean(currentValues.apiKey?.trim());
      const usesAi = mode !== "memory";

      if (usesAi && !hasApiKey) {
        toast.add({
          title: "No Gemini API key set.",
          description: "Add a key in Settings to use AI suggestions.",
          type: "info",
        });
      } else if (usesAi && !currentValues.rawSources.resume.trim()) {
        toast.add({
          title: "Resume is empty.",
          description: "AI suggestions will have limited context.",
          type: "info",
        });
      }

      // Never show stale suggestions from a previous page/run.
      setReviewSuggestions([]);
      setReviewSummary(null);
      setIsAnalyzing(true);

      try {
        const tab = await getActiveTab();
        if (!tab.id) throw new Error("No active tab found.");
        const tabId = tab.id;
        const scanResponse = await scanTabPage(tabId);

        if (!scanResponse?.fields?.length) {
          toast.add({ title: "No form fields detected on this page.", type: "error" });
          return;
        }

        // If the top frame could not report its URL, the tab URL is the
        // authoritative fallback (same page, always the top document).
        const siteUrl = scanResponse.siteUrl || tab.url || "";
        const domain = normalizeDomain(siteUrl);
        const siteHistory = storageState?.history.find(
          (entry) => entry.key === `${domain}::${scanResponse.ats}`,
        );

        const response = await sendRuntimeMessage<FillFormResponse>({
          action: "FILL_FORM",
          payload: {
            fields: scanResponse.fields,
            jobDescription: scanResponse.jobDescription,
            pageTitle: scanResponse.pageTitle,
            siteUrl,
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
            mode,
          },
        });

        if (!response.success || !response.suggestions) {
          throw new Error(response.error || "Failed to analyze the form.");
        }

        const suggestions = response.suggestions;

        if (!suggestions.length) {
          setReviewSummary({
            pageTitle: scanResponse.pageTitle,
            siteUrl,
            ats: scanResponse.ats,
            totalFieldsDetected: scanResponse.fields.length,
            tabId,
          });
          setReviewSuggestions([]);
          toast.add({
            title:
              mode === "memory"
                ? "No remembered answers match this form yet."
                : "Nothing left to fill on this page.",
            description:
              mode === "memory"
                ? "Apply a form once and it will be remembered next time."
                : undefined,
            type: "info",
          });
          return;
        }

        setReviewSummary({
          pageTitle: scanResponse.pageTitle,
          siteUrl,
          ats: scanResponse.ats,
          totalFieldsDetected: scanResponse.fields.length,
          tabId,
        });
        setReviewSuggestions(
          suggestions.map((suggestion) => ({
            ...suggestion,
            accepted: !suggestion.needsReview,
            editedValue: suggestion.value,
            originalValue: suggestion.value,
            applyStatus: null,
          })),
        );
        toast.add({
          title: `${suggestions.length} suggestion${suggestions.length === 1 ? "" : "s"} ready to review.`,
          type: "success",
        });
      } catch (error) {
        toast.add({
          title: toErrorMessage(error, "Failed to analyze form."),
          type: "error",
        });
      } finally {
        setIsAnalyzing(false);
      }
    },
    [form, storageState],
  );

  const applySuggestions = useCallback(
    async (mode: "approved" | "high-confidence") => {
      if (!reviewSuggestions.length || !reviewSummary) {
        toast.add({ title: "Run the analysis first.", type: "error" });
        return;
      }

      const filtered = reviewSuggestions.filter((suggestion) => {
        if (mode === "high-confidence") {
          return suggestion.accepted && suggestion.confidence === "high";
        }
        return suggestion.accepted;
      });

      if (!filtered.length) {
        toast.add({ title: "No suggestions selected for filling.", type: "error" });
        return;
      }

      setIsApplying(true);

      try {
        // Apply to the tab that was analyzed, and only if it still shows the
        // same page. Otherwise values could land on an unrelated site.
        const summary = reviewSummary;
        const tab = await getTab(summary.tabId);
        // tab.url is only readable while the tab has an activeTab grant; when
        // it is unavailable we still target the analyzed tab id.
        const pageChanged =
          !tab ||
          (tab.url && pageIdentity(tab.url) !== pageIdentity(summary.siteUrl));

        if (pageChanged) {
          toast.add({
            title: "The page changed since the analysis.",
            description: "Run the analysis again on the current tab.",
            type: "error",
          });
          return;
        }

        const tabId = summary.tabId;
        // allSettled so one navigation mid-run cannot abort the other fields.
        const settled = await Promise.allSettled(
          filtered.map(async (suggestion) => {
            const response = await applyFieldValue(
              tabId,
              suggestion.fieldId,
              suggestion.editedValue,
            );
            return { suggestion, success: Boolean(response?.success) };
          }),
        );

        const results = settled.map((item, index) => {
          if (item.status === "fulfilled") return item.value;
          return { suggestion: filtered[index], success: false };
        });

        setReviewSuggestions((current) =>
          current.map((suggestion) => {
            const result = results.find((item) => item.suggestion.fieldId === suggestion.fieldId);
            if (!result) return suggestion;
            return { ...suggestion, applyStatus: result.success ? "applied" : "failed" };
          }),
        );

        const appliedCount = results.filter((result) => result.success).length;
        const failedCount = results.length - appliedCount;
        const domain = normalizeDomain(reviewSummary.siteUrl);

        // Learn the values that actually landed, not the ones we proposed.
        const learned = results
          .filter((result) => result.success)
          .map((result) => ({
            label: result.suggestion.label,
            value: result.suggestion.editedValue,
            riskLevel: result.suggestion.riskLevel,
          }));

        if (learned.length) {
          // Memory is a side effect: its failure must not abort history or
          // turn a successful fill into "Failed to apply suggestions."
          try {
            const memoryResponse = await rememberAnswers(
              reviewSummary.siteUrl,
              reviewSummary.ats,
              learned,
            );
            if (!memoryResponse?.success) {
              toast.add({
                title: "Answers could not be remembered this time.",
                type: "warning",
              });
            }
          } catch {
            toast.add({
              title: "Answers could not be remembered this time.",
              type: "warning",
            });
          }
        }

        const entry: SiteHistoryEntry = {
          key: `${domain}::${reviewSummary.ats}`,
          domain,
          ats: reviewSummary.ats,
          lastRunAt: new Date().toISOString(),
          totalFieldsDetected: reviewSummary.totalFieldsDetected,
          totalSuggestions: reviewSuggestions.length,
          totalApplied: appliedCount,
          failedFieldLabels: results
            .filter((result) => !result.success)
            .map((result) => result.suggestion.label),
          manuallyEditedFieldLabels: filtered
            .filter((suggestion) => suggestion.editedValue !== suggestion.originalValue)
            .map((suggestion) => suggestion.label),
        };

        const nextHistory = [
          entry,
          ...(storageState?.history ?? []).filter((item) => item.key !== entry.key),
        ].slice(0, 12);

        await persist(
          form.getValues() as unknown as ProfileFormValues,
          storageState?.profile.lockedFields ?? [],
          storageState?.profile.generatedAt ?? null,
          nextHistory,
        );

        toast.add({
          title:
            failedCount > 0
              ? `Applied ${appliedCount}, failed ${failedCount}.`
              : `Applied ${appliedCount} suggestions.`,
          type: failedCount > 0 ? "warning" : "success",
        });
      } catch (error) {
        toast.add({
          title: toErrorMessage(error, "Failed to apply suggestions."),
          type: "error",
        });
      } finally {
        setIsApplying(false);
      }
    },
    [form, persist, reviewSuggestions, reviewSummary, storageState],
  );

  const generateProfile = useCallback(async () => {
    const currentValues = form.getValues() as unknown as ProfileFormValues;

    if (!currentValues.apiKey) {
      throw new Error("Add your Gemini API key in Settings first.");
    }

    if (!currentValues.rawSources.resume.trim()) {
      throw new Error("Paste your resume before generating the profile.");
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
          acc[key] =
            currentValues.preferManualOverrides && lockedSet.has(key)
              ? currentValues.structuredProfile[key]
              : (response.profile?.[key] ?? currentValues.structuredProfile[key]);
          return acc;
        },
        { ...currentValues.structuredProfile },
      );

      const nextValues: ProfileFormValues = {
        ...currentValues,
        structuredProfile: nextStructuredProfile,
      };

      form.reset(nextValues as unknown as TFieldValues);
      await persist(
        nextValues,
        lockedFields,
        response.generatedAt ?? new Date().toISOString(),
        storageState?.history ?? [],
      );
      toast.add({ title: "Profile generated from CV and links.", type: "success" });
    } catch (error) {
      toast.add({
        title: toErrorMessage(error, "Failed to generate profile."),
        type: "error",
      });
    } finally {
      setIsGeneratingProfile(false);
    }
  }, [form, persist, storageState]);

  const updateSuggestion = useCallback(
    (fieldId: string, patch: Partial<Pick<ReviewSuggestion, "accepted" | "editedValue">>) => {
      setReviewSuggestions((current) =>
        current.map((suggestion) =>
          suggestion.fieldId === fieldId ? { ...suggestion, ...patch } : suggestion,
        ),
      );
    },
    [],
  );

  const focusFieldOnPage = useCallback(
    async (fieldId: string) => {
      const tabId = reviewSummary?.tabId;
      if (!tabId) return;

      try {
        await highlightFieldOnPage(tabId, fieldId);
      } catch {
        // Highlighting is best-effort.
      }
    },
    [reviewSummary?.tabId],
  );

  const unlockOverrides = useCallback(async () => {
    if (!storageState) return;

    try {
      const current = form.getValues() as unknown as ProfileFormValues;
      const values: ProfileFormValues = {
        ...current,
        // Clearing locks while the switch stays on would silently re-lock
        // every dirty field on the next save.
        preferManualOverrides: false,
        structuredProfile: {
          ...current.structuredProfile,
          linkedin: current.structuredProfile.linkedin || current.rawSources.linkedin,
          github: current.structuredProfile.github || current.rawSources.github,
          portfolio: current.structuredProfile.portfolio || current.rawSources.portfolio,
        },
      };

      await persist(
        values,
        [],
        storageState.profile.generatedAt ?? null,
        storageState.history ?? [],
      );
      form.reset(values as unknown as TFieldValues);
      toast.add({ title: "Manual locks cleared.", type: "success" });
    } catch (error) {
      toast.add({
        title: toErrorMessage(error, "Failed to clear manual locks."),
        type: "error",
      });
    }
  }, [form, persist, storageState]);

  const approvedCount = useMemo(
    () => reviewSuggestions.filter((suggestion) => suggestion.accepted).length,
    [reviewSuggestions],
  );

  const highConfidenceCount = useMemo(
    () =>
      reviewSuggestions.filter(
        (suggestion) => suggestion.accepted && suggestion.confidence === "high",
      ).length,
    [reviewSuggestions],
  );

  return {
    storageState,
    isHydrated,
    isAnalyzing,
    isApplying,
    isGeneratingProfile,
    reviewSuggestions,
    reviewSummary,
    approvedCount,
    highConfidenceCount,
    saveProfile,
    analyzeCurrentForm,
    applySuggestions,
    generateProfile,
    updateSuggestion,
    focusFieldOnPage,
    unlockOverrides,
  };
}