import { useCallback, useEffect, useMemo, useState } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";

import {
  applyFieldValue,
  getActiveTabId,
  highlightFieldOnPage,
  normalizeDomain,
  rememberAnswers,
  scanActivePage,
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
};

function toErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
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

    getStorageState().then((state) => {
      if (cancelled) return;
      setStorageState(state);
      form.reset(mapStateToFormValues(state) as unknown as TFieldValues);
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
    [],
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

      setIsAnalyzing(true);

      try {
        const scanResponse = await scanActivePage();

        if (!scanResponse?.fields?.length) {
          toast.add({ title: "No form fields detected on this page.", type: "error" });
          return;
        }

        const domain = normalizeDomain(scanResponse.siteUrl);
        const siteHistory = storageState?.history.find(
          (entry) => entry.key === `${domain}::${scanResponse.ats}`,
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
            siteUrl: scanResponse.siteUrl,
            ats: scanResponse.ats,
            totalFieldsDetected: scanResponse.fields.length,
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
          siteUrl: scanResponse.siteUrl,
          ats: scanResponse.ats,
          totalFieldsDetected: scanResponse.fields.length,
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
        const tabId = await getActiveTabId();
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
          await rememberAnswers(reviewSummary.siteUrl, reviewSummary.ats, learned);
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

  const focusFieldOnPage = useCallback(async (fieldId: string) => {
    try {
      const tabId = await getActiveTabId();
      await highlightFieldOnPage(tabId, fieldId);
    } catch {
      // Highlighting is best-effort.
    }
  }, []);

  const unlockOverrides = useCallback(async () => {
    if (!storageState) return;
    await persist(
      form.getValues() as unknown as ProfileFormValues,
      [],
      storageState.profile.generatedAt ?? null,
      storageState.history ?? [],
    );
    toast.add({ title: "Manual locks cleared.", type: "success" });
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