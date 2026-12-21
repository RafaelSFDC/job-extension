import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import {
  getStorageState,
  subscribeStorageState,
  updateStorageState,
} from "@/lib/storage";
import {
  loadReviewSession,
  saveReviewSession,
  subscribeReviewSession,
} from "@/lib/review-session";
import type { ReviewSuggestion, ReviewSummary } from "@/lib/review-types";
import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_MODEL,
  MAX_SCAN_FIELDS,
  PROFILE_KEYS,
  type AppStorageState,
  type AiProvider,
  type FillMode,
  type SiteHistoryEntry,
  type StructuredProfile,
  type StructuredProfileKey,
} from "@/lib/types";
import { toast } from "@/components/ui/toast";

export type { ReviewSuggestion, ReviewSummary } from "@/lib/review-types";

function toErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function missingCredentialsCopy(provider: AiProvider) {
  return provider === "ollama"
    ? {
        title: "Ollama is not configured.",
        description: "Set the Ollama base URL and model in Settings.",
      }
    : {
        title: "No API key set.",
        description: "Add a key in Settings to use AI suggestions.",
      };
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

export function useAutofillFlow<TFieldValues extends FieldValues>(
  form: UseFormReturn<TFieldValues>,
  contextTabId: number | null = null,
  contextTabIdReady = true,
  contextPageUrl: string | null = null,
) {
  const [storageState, setStorageState] = useState<AppStorageState | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [isGeneratingProfile, setIsGeneratingProfile] = useState(false);
  const [reviewSuggestions, setReviewSuggestions] = useState<ReviewSuggestion[]>([]);
  const [reviewSummary, setReviewSummary] = useState<ReviewSummary | null>(null);
  const [fillMode, setFillMode] = useState<FillMode>("memory");
  const [sessionReady, setSessionReady] = useState(false);
  // AI modes send page data to Gemini: the user confirms once per run.
  const [pendingAiConfirmation, setPendingAiConfirmation] = useState<FillMode | null>(
    null,
  );
  // A run started in this context always wins over a restored session.
  const analysisStartedRef = useRef(false);
  const analysisActiveRef = useRef(false);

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

  // Keep storageState in step with writes made by other widget instances.
  // The form is intentionally not reset: it holds the user's draft.
  useEffect(
    () =>
      subscribeStorageState((next) => {
        setStorageState((current) =>
          current && JSON.stringify(current) === JSON.stringify(next)
            ? current
            : next,
        );
      }),
    [],
  );

  // Restore a review that survived closing the widget, and follow updates
  // made by another open instance.
  useEffect(() => {
    // Wait until the hosting tab id is known, so the right session is read.
    if (!contextTabIdReady) return;

    let cancelled = false;

    loadReviewSession(contextTabId).then((session) => {
      if (cancelled) return;

      // Do not overwrite a run that already started in this context, and drop
      // a session recorded for a different tab or a different page (the tab id
      // survives navigation, the page does not). Without a known tab id a
      // session can never be attributed safely, so nothing is restored.
      const sameTab =
        contextTabId !== null &&
        session?.summary != null &&
        session.summary.tabId === contextTabId;
      const samePage =
        contextPageUrl === null ||
        session?.summary == null ||
        pageIdentity(session.summary.siteUrl) === pageIdentity(contextPageUrl);

      const isCompatible =
        session !== null && !analysisStartedRef.current && sameTab && samePage;

      if (isCompatible && session) {
        setReviewSuggestions((current) =>
          current.length ? current : session.suggestions,
        );
        setReviewSummary((current) => current ?? session.summary);
        // Only restore the mode while it is still the untouched default.
        setFillMode((current) => (current === "memory" ? session.fillMode : current));
      }

      setSessionReady(true);
    });

    const unsubscribe = subscribeReviewSession(contextTabId, (session) => {
      // Never replace an analysis/apply that is in flight here.
      if (analysisActiveRef.current) return;
      // Updates from another tab (or without a tab to attribute them to)
      // must not bleed into this widget.
      if (
        contextTabId === null ||
        session.summary == null ||
        session.summary.tabId !== contextTabId
      ) {
        return;
      }

      setReviewSuggestions(session.suggestions);
      setReviewSummary(session.summary);
      setFillMode(session.fillMode);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [contextTabId, contextTabIdReady, contextPageUrl]);

  // Persist the review (debounced). Content dedupe inside saveReviewSession
  // prevents two instances from echoing each other forever.
  useEffect(() => {
    if (!isHydrated || !sessionReady) return;
    // Without a reliable tab id the shared fallback key cannot be attributed:
    // another tab's widget could read or overwrite it.
    if (contextTabId === null) return;
    // An empty review is never worth persisting: this also keeps a failed
    // analysis from wiping the previous stored session.
    if (!reviewSuggestions.length && !reviewSummary) return;

    const timer = window.setTimeout(() => {
      // Do not persist the cleared state of a run that is still in flight:
      // it would wipe this tab's saved review and other open instances.
      if (analysisActiveRef.current) return;

      void saveReviewSession(contextTabId, {
        suggestions: reviewSuggestions,
        summary: reviewSummary,
        fillMode,
        savedAt: new Date().toISOString(),
      });
    }, 300);

    return () => window.clearTimeout(timer);
  }, [
    reviewSuggestions,
    reviewSummary,
    fillMode,
    isHydrated,
    sessionReady,
    contextTabId,
    // Re-run when a run finishes so its final state (e.g. apply statuses)
    // is persisted even though the ref guard blocked the in-flight save.
    isAnalyzing,
    isApplying,
  ]);

  const persist = useCallback(
    async (
      values: ProfileFormValues,
      lockedFieldsUpdater: (
        current: StructuredProfileKey[],
      ) => StructuredProfileKey[],
      generatedAt: string | null,
      options: {
        historyUpdater?: (history: SiteHistoryEntry[]) => SiteHistoryEntry[];
        writeSettings?: boolean;
        writeProfile?: boolean;
      } = {},
    ) => {
      if (!storageState) {
        throw new Error(
          "Your saved settings could not be loaded. Reload the page and try again.",
        );
      }

      const {
        historyUpdater = (history: SiteHistoryEntry[]) => history,
        writeSettings = true,
        writeProfile = true,
      } = options;

      // Read-modify-write under a cross-context lock: another widget instance
      // cannot overwrite the history or locks we are merging here. Only what
      // this action really edits is replaced: a stale draft in one instance
      // must not clobber settings or profile saved by another.
      const nextState = await updateStorageState((current) => ({
        version: 1,
        settings: writeSettings
          ? {
              apiKey: values.apiKey || "",
              model: values.model || DEFAULT_MODEL,
              customPrompt: values.customPrompt || "",
              provider: values.provider ?? DEFAULT_AI_PROVIDER,
              baseUrl: values.baseUrl || "",
            }
          : current.settings,
        profile: writeProfile
          ? buildCandidateProfile(
              values,
              lockedFieldsUpdater(current.profile.lockedFields),
              generatedAt,
            )
          : current.profile,
        history: historyUpdater(current.history ?? []).slice(0, 12),
      }));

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
          // Union with the latest persisted locks inside the lock, so two
          // instances saving different dirty fields do not lose each other.
          (current) =>
            normalizedValues.preferManualOverrides
              ? [...new Set([...current, ...dirtyKeys])]
              : [],
          storageState?.profile.generatedAt ?? null,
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

  const runAnalysis = useCallback(
    async (mode: FillMode) => {
      const currentValues = form.getValues() as unknown as ProfileFormValues;
      const provider = currentValues.provider ?? DEFAULT_AI_PROVIDER;
      const hasCredentials =
        Boolean(currentValues.apiKey?.trim()) || provider === "ollama";
      const usesAi = mode !== "memory";

      if (usesAi && !hasCredentials) {
        toast.add({
          ...missingCredentialsCopy(provider),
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
      analysisStartedRef.current = true;
      analysisActiveRef.current = true;
      setReviewSuggestions([]);
      setReviewSummary(null);
      setIsAnalyzing(true);

      try {
        // Prefer the tab hosting this widget; the active tab is only a
        // fallback when the widget runs standalone.
        const tab =
          contextTabId !== null ? await getTab(contextTabId) : await getActiveTab();
        if (!tab?.id) throw new Error("No active tab found.");
        const tabId = tab.id;
        const scanResponse = await scanTabPage(tabId);

        if (!scanResponse?.fields?.length) {
          toast.add({ title: "No form fields detected on this page.", type: "error" });
          return;
        }

        if (scanResponse.truncated) {
          toast.add({
            title: "This form is very large.",
            description: `Only the first ${MAX_SCAN_FIELDS} fields were analyzed.`,
            type: "info",
          });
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
              provider: currentValues.provider ?? DEFAULT_AI_PROVIDER,
              baseUrl: currentValues.baseUrl || "",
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
        analysisActiveRef.current = false;
      }
    },
    [contextTabId, form, storageState],
  );

  const analyzeCurrentForm = useCallback(
    (mode: FillMode) => {
      // AI modes ship field labels and typed values to Gemini: require an
      // explicit confirmation before anything leaves the machine.
      if (mode !== "memory") {
        setPendingAiConfirmation(mode);
        return Promise.resolve();
      }
      return runAnalysis(mode);
    },
    [runAnalysis],
  );

  const confirmAiSend = useCallback(() => {
    const mode = pendingAiConfirmation;
    setPendingAiConfirmation(null);
    return mode ? runAnalysis(mode) : Promise.resolve();
  }, [pendingAiConfirmation, runAnalysis]);

  const cancelAiSend = useCallback(() => setPendingAiConfirmation(null), []);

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

      analysisActiveRef.current = true;
      setIsApplying(true);

      try {
        // Apply to the tab that was analyzed, and only if it still shows the
        // same page. Otherwise values could land on an unrelated site.
        const summary = reviewSummary;
        const tab = await getTab(summary.tabId);

        // Without tab.url the page cannot be confirmed: refuse instead of
        // trusting the tab id alone.
        if (!tab?.url) {
          toast.add({
            title: "This page cannot be confirmed for filling.",
            description:
              "Open the widget from the toolbar on the analyzed tab and run the analysis again.",
            type: "error",
          });
          return;
        }

        if (pageIdentity(tab.url) !== pageIdentity(summary.siteUrl)) {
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
              "site",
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

        await persist(
          form.getValues() as unknown as ProfileFormValues,
          // Applying does not touch manual locks.
          (current) => current,
          storageState?.profile.generatedAt ?? null,
          {
            // A fill only appends history: it never saves settings or profile.
            writeSettings: false,
            writeProfile: false,
            historyUpdater: (history) => [
              entry,
              ...history.filter((item) => item.key !== entry.key),
            ],
          },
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
        analysisActiveRef.current = false;
      }
    },
    [form, persist, reviewSuggestions, reviewSummary, storageState],
  );

  const generateProfile = useCallback(async () => {
    const currentValues = form.getValues() as unknown as ProfileFormValues;
    const provider = currentValues.provider ?? DEFAULT_AI_PROVIDER;
    const hasCredentials =
      Boolean(currentValues.apiKey?.trim()) || provider === "ollama";
    const missingCredentialsMessage =
      provider === "ollama"
        ? "Configure the Ollama base URL and model in Settings first."
        : "Add your API key in Settings first.";

    if (!hasCredentials) {
      throw new Error(missingCredentialsMessage);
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
            provider: currentValues.provider ?? DEFAULT_AI_PROVIDER,
            baseUrl: currentValues.baseUrl || "",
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
        // Generation preserves whatever locks exist at write time.
        (current) => current,
        response.generatedAt ?? new Date().toISOString(),
        // Generating a profile never saves the settings draft.
        { writeSettings: false },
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
      if (tabId == null) return;

      try {
        await highlightFieldOnPage(tabId, fieldId);
      } catch {
        // Highlighting is best-effort.
      }
    },
    [reviewSummary?.tabId],
  );

  const unlockOverrides = useCallback(async () => {
    try {
      // Only the lock state is written: a settings/profile draft from this
      // instance must not overwrite what another instance saved.
      const nextState = await updateStorageState((current) => ({
        ...current,
        profile: {
          ...current.profile,
          // Clearing locks while the switch stays on would silently re-lock
          // every dirty field on the next save.
          preferManualOverrides: false,
          lockedFields: [],
        },
      }));
      setStorageState(nextState);
      (form as unknown as UseFormReturn<ProfileFormValues>).setValue(
        "preferManualOverrides",
        false,
        { shouldDirty: false },
      );
      toast.add({ title: "Manual locks cleared.", type: "success" });
    } catch (error) {
      toast.add({
        title: toErrorMessage(error, "Failed to clear manual locks."),
        type: "error",
      });
    }
  }, [form]);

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
    fillMode,
    setFillMode,
    approvedCount,
    highConfidenceCount,
    pendingAiConfirmation,
    saveProfile,
    analyzeCurrentForm,
    confirmAiSend,
    cancelAiSend,
    applySuggestions,
    generateProfile,
    updateSuggestion,
    focusFieldOnPage,
    unlockOverrides,
  };
}