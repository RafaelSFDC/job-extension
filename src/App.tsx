import { lazy, Suspense, useEffect, useState } from "react";
import {
  BrainIcon,
  MinimizeIcon,
  ScanSearchIcon,
  SparklesIcon,
} from "lucide-react";
import {
  useForm,
  useWatch,
  type FieldErrors,
  type Resolver,
  type UseFormReturn,
} from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { DataBackup } from "@/components/data-backup";
import { ModeToggle } from "@/components/mode-toggle";
import { ProfileCompleteness } from "@/components/profile-completeness";
import {
  ProfileFieldSet,
  type ProfileFieldGroupConfig,
} from "@/components/profile-field-set";
// Only rendered on the data settings view, so keep it out of the first chunk.
const StoredAnswers = lazy(() =>
  import("@/components/stored-answers").then((module) => ({
    default: module.StoredAnswers,
  })),
);
import { SuggestionReviewItem } from "@/components/suggestion-review-item";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Toaster, toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAutofillFlow } from "@/hooks/use-autofill-flow";
import { computeCompleteness } from "@/lib/completeness";
import { normalizeDomain, sendRuntimeMessage } from "@/lib/messaging";
import {
  EMPTY_PROFILE_FORM_VALUES,
  profileSchema,
  type ProfileFormValues,
} from "@/lib/profile-schema";
import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OPENAI_BASE_URL,
  type FillMode,
  type AiProvider,
} from "@/lib/types";

type TabValue = "fill" | "profile" | "settings";

const FILL_MODES: Array<{ value: FillMode; label: string; hint: string; icon: React.ReactNode }> = [
  {
    value: "memory",
    label: "Remembered",
    hint: "Reuses answers you already gave, here or on another application. No AI.",
    icon: <BrainIcon />,
  },
  {
    value: "ai-empty",
    label: "AI empty",
    hint: "AI fills only the fields still blank, leaving what you typed untouched.",
    icon: <SparklesIcon />,
  },
  {
    value: "ai-full",
    label: "AI complete",
    hint: "AI answers every field, including the ones already filled.",
    icon: <ScanSearchIcon />,
  },
];

const MODELS = [
  { value: "gemini-2.5-flash", label: "Gemini 2.5 Flash", hint: "Recommended" },
  { value: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", hint: "Cheapest" },
  { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro", hint: "Best quality" },
] as const;

const MODEL_ITEMS = MODELS.map((model) => ({
  value: model.value,
  label: `${model.label} · ${model.hint}`,
}));

const PROVIDER_ITEMS: Array<{ value: AiProvider; label: string }> = [
  { value: "gemini", label: "Gemini" },
  { value: "openai", label: "OpenAI-compatible" },
  { value: "ollama", label: "Ollama (local)" },
];

function missingCredentialsMessage(provider: AiProvider) {
  return provider === "ollama"
    ? "Configure Ollama first."
    : "Add your API key in Settings first.";
}

const SOURCE_GROUPS: ProfileFieldGroupConfig[] = [
  {
    id: "sources",
    fields: [
      {
        group: "rawSources",
        name: "resume",
        label: "Resume",
        placeholder: "Paste the full CV text here...",
        multiline: true,
        rows: 8,
      },
      {
        group: "rawSources",
        name: "linkedin",
        label: "LinkedIn URL",
        placeholder: "linkedin.com/in/...",
        type: "url",
      },
      {
        group: "rawSources",
        name: "github",
        label: "GitHub URL",
        placeholder: "github.com/...",
        type: "url",
      },
      {
        group: "rawSources",
        name: "portfolio",
        label: "Portfolio URL",
        placeholder: "portfolio.dev",
        type: "url",
      },
      {
        group: "rawSources",
        name: "notes",
        label: "Notes",
        placeholder: "Extra context, availability, preferred markets...",
        multiline: true,
        rows: 3,
      },
    ],
  },
];

const PROFILE_GROUPS: ProfileFieldGroupConfig[] = [
  {
    id: "structured",
    columns: 2,
    fields: [
      { group: "structuredProfile", name: "fullName", label: "Full name" },
      { group: "structuredProfile", name: "email", label: "Email", type: "email" },
      { group: "structuredProfile", name: "phone", label: "Phone", type: "tel" },
      {
        group: "structuredProfile",
        name: "linkedin",
        label: "LinkedIn",
        type: "url",
      },
      { group: "structuredProfile", name: "github", label: "GitHub", type: "url" },
      {
        group: "structuredProfile",
        name: "portfolio",
        label: "Portfolio",
        type: "url",
      },
      { group: "structuredProfile", name: "city", label: "City" },
      { group: "structuredProfile", name: "state", label: "State" },
      { group: "structuredProfile", name: "country", label: "Country" },
      { group: "structuredProfile", name: "zipCode", label: "Zip code" },
      {
        group: "structuredProfile",
        name: "currentRole",
        label: "Current role",
      },
      {
        group: "structuredProfile",
        name: "yearsOfExperience",
        label: "Years of experience",
      },
      {
        group: "structuredProfile",
        name: "noticePeriod",
        label: "Notice period",
      },
      {
        group: "structuredProfile",
        name: "salaryExpectation",
        label: "Salary expectation",
      },
      {
        group: "structuredProfile",
        name: "highestDegree",
        label: "Highest degree",
      },
      {
        group: "structuredProfile",
        name: "university",
        label: "University",
      },
      {
        group: "structuredProfile",
        name: "englishLevel",
        label: "English level",
      },
    ],
  },
];

function isEmbeddedWidget() {
  return (
    window.parent !== window &&
    new URLSearchParams(window.location.search).get("embedded") === "1"
  );
}

function minimizeWidget() {
  const origins = (
    window.location as Location & { ancestorOrigins?: DOMStringList }
  ).ancestorOrigins;
  const ancestorOrigin = origins?.[0];
  // Only the embedding page should be able to receive this message. An
  // opaque origin serializes as "null", which postMessage rejects.
  const targetOrigin =
    ancestorOrigin && ancestorOrigin !== "null" ? ancestorOrigin : "*";

  window.parent.postMessage(
    { source: "job-extension-ui", type: "MINIMIZE_WIDGET" },
    targetOrigin,
  );
}

type WatchedProfileValues = {
  apiKey?: string;
  model?: string;
  customPrompt?: string;
  provider?: AiProvider;
  baseUrl?: string;
  preferManualOverrides?: boolean;
  rawSources?: Partial<ProfileFormValues["rawSources"]>;
  structuredProfile?: Partial<ProfileFormValues["structuredProfile"]>;
};

function mergeWithDefaults(
  watched: WatchedProfileValues | undefined,
): ProfileFormValues {
  return {
    ...EMPTY_PROFILE_FORM_VALUES,
    ...watched,
    rawSources: {
      ...EMPTY_PROFILE_FORM_VALUES.rawSources,
      ...watched?.rawSources,
    },
    structuredProfile: {
      ...EMPTY_PROFILE_FORM_VALUES.structuredProfile,
      ...watched?.structuredProfile,
    },
  };
}

/**
 * Subscribes to the whole form, but only re-renders this small subtree on each
 * keystroke instead of the entire app.
 */
function LiveProfileCompleteness({
  form,
}: {
  form: UseFormReturn<ProfileFormValues>;
}) {
  const watched = useWatch({ control: form.control });
  return <ProfileCompleteness sections={computeCompleteness(mergeWithDefaults(watched))} />;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabValue>("fill");
  const [embedded] = useState(isEmbeddedWidget);
  const [pageUrl] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("pageUrl"),
  );
  // Injected by the content script, but only trusted once the hosting tab
  // confirms it. Null when the widget is opened standalone.
  const [tabId, setTabId] = useState<number | null>(null);
  const [tabIdReady, setTabIdReady] = useState(!embedded);

  // Escape inside the widget iframe never reaches the host document, so the
  // app itself has to ask the host to minimize. Open popups (select, menu)
  // keep their own Escape handling.
  useEffect(() => {
    if (!embedded) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="listbox"], [role="menu"]')) return;
      minimizeWidget();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [embedded]);

  useEffect(() => {
    if (!embedded) return;

    let cancelled = false;
    const raw = new URLSearchParams(window.location.search).get("tabId");
    const parsed = raw ? Number(raw) : Number.NaN;
    const declared = Number.isInteger(parsed) && parsed >= 0 ? parsed : null;

    sendRuntimeMessage<{ tabId: number | null }>({ action: "GET_TAB_ID" })
      .then((response) => {
        if (cancelled) return;
        const actual =
          typeof response?.tabId === "number" ? response.tabId : null;
        // A page could embed the widget with a forged tabId; the host tab is
        // authoritative, so the URL value is only kept when they agree.
        setTabId(declared !== null && declared === actual ? declared : actual);
        setTabIdReady(true);
      })
      .catch(() => {
        if (cancelled) return;
        setTabId(null);
        setTabIdReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [embedded]);

  const form = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema) as Resolver<ProfileFormValues>,
    defaultValues: EMPTY_PROFILE_FORM_VALUES,
    mode: "onSubmit",
  });

  const flow = useAutofillFlow(form, tabId, tabIdReady, pageUrl);

  // Narrow subscriptions: only what the shell actually renders.
  const apiKey = useWatch({ control: form.control, name: "apiKey" });
  const model = useWatch({ control: form.control, name: "model" });
  const provider = useWatch({ control: form.control, name: "provider" });
  const selectedProvider = provider ?? DEFAULT_AI_PROVIDER;
  const hasCredentials =
    Boolean(apiKey?.trim()) || selectedProvider === "ollama";
  const preferManualOverrides = useWatch({
    control: form.control,
    name: "preferManualOverrides",
  });

  const lockedFieldCount = flow.storageState?.profile.lockedFields.length ?? 0;
  const history = flow.storageState?.history ?? [];
  const latestHistory = history[0];

  const handleGenerateProfile = () => {
    const currentValues = form.getValues();
    const currentProvider = currentValues.provider ?? DEFAULT_AI_PROVIDER;
    const hasCredentials =
      Boolean(currentValues.apiKey?.trim()) || currentProvider === "ollama";

    if (!hasCredentials) {
      toast.add({
        title: missingCredentialsMessage(currentProvider),
        type: "error",
      });
      setActiveTab("settings");
      return;
    }

    if (currentProvider !== "gemini" && !currentValues.baseUrl) {
      toast.add({
        title: "Set the API base URL in Settings first.",
        type: "error",
      });
      setActiveTab("settings");
      return;
    }

    if (!currentValues.rawSources.resume.trim()) {
      toast.add({
        title: "Paste your resume in the Profile tab first.",
        type: "error",
      });
      setActiveTab("profile");
      return;
    }

    void flow.generateProfile();
  };

  const handleInvalid = (errors: FieldErrors<ProfileFormValues>) => {
    toast.add({
      title: "Fix the highlighted fields before saving.",
      type: "error",
    });
    setActiveTab(
      errors.apiKey ||
        errors.model ||
        errors.provider ||
        errors.baseUrl ||
        errors.customPrompt
        ? "settings"
        : "profile",
    );
  };

  return (
    <TooltipProvider>
      <div
        className={
          embedded
            ? "@container flex h-full min-h-0 flex-col overflow-hidden rounded-[24px] border border-border/60 bg-background text-foreground shadow-2xl"
            : "@container flex min-h-full w-full flex-col bg-background text-foreground"
        }
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border/60 px-4 py-3">
          <div className="min-w-0">
            <h1 className="font-heading text-base leading-tight font-medium">
              AI Job Autofill
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Review every suggestion before it reaches the page.
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <ModeToggle />
            {embedded && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      onClick={minimizeWidget}
                      aria-label="Minimize widget"
                    />
                  }
                >
                  <MinimizeIcon />
                </TooltipTrigger>
                <TooltipContent>Minimize</TooltipContent>
              </Tooltip>
            )}
          </div>
        </header>

        <form
          onSubmit={form.handleSubmit(flow.saveProfile, handleInvalid)}
          noValidate
          className="flex min-h-0 flex-1 flex-col"
        >
          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as TabValue)}
            className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-3"
          >
            <TabsList className="w-full">
              <TabsTrigger value="fill">Fill</TabsTrigger>
              <TabsTrigger value="profile">Profile</TabsTrigger>
              <TabsTrigger value="settings">Settings</TabsTrigger>
            </TabsList>

            <ScrollArea className="min-h-0 flex-1">
              <div className="flex flex-col gap-3 pr-2 pb-1">
                <TabsContent value="fill" className="flex flex-col gap-3">
                  <Card>
                    <CardHeader>
                      <CardTitle>Review before fill</CardTitle>
                      <CardDescription>
                        Analyze the current page, review each suggestion, then apply only what
                        you approve.
                      </CardDescription>
                      <CardAction>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={handleGenerateProfile}
                          disabled={flow.isGeneratingProfile || !flow.isHydrated}
                        >
                          {flow.isGeneratingProfile && (
                            <Spinner data-icon="inline-start" />
                          )}
                          Improve profile
                        </Button>
                      </CardAction>
                    </CardHeader>

                    <CardContent className="flex flex-col gap-3">
                      <LiveProfileCompleteness form={form} />

                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="flex flex-col gap-1 rounded-lg border border-border/60 px-3 py-2">
                          <span className="text-[0.7rem] tracking-wide text-muted-foreground uppercase">
                            Last site memory
                          </span>
                          <span className="truncate text-sm font-medium">
                            {latestHistory ? latestHistory.domain : "No runs yet"}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {latestHistory
                              ? `${latestHistory.totalApplied} applied on ${latestHistory.ats}`
                              : "Appears after your first reviewed fill."}
                          </span>
                        </div>
                        <div className="flex flex-col gap-1 rounded-lg border border-border/60 px-3 py-2">
                          <span className="text-[0.7rem] tracking-wide text-muted-foreground uppercase">
                            Pending review
                          </span>
                          <span className="text-sm font-medium tabular-nums">
                            {flow.approvedCount} of {flow.reviewSuggestions.length} approved
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {flow.highConfidenceCount} high-confidence suggestions
                          </span>
                        </div>
                      </div>

                      <ToggleGroup
                        value={[flow.fillMode]}
                        onValueChange={(value) => {
                          const next = value[0];
                          if (next && FILL_MODES.some((item) => item.value === next)) {
                            flow.setFillMode(next as FillMode);
                          }
                        }}
                        variant="outline"
                        size="sm"
                        className="w-full"
                      >
                        {FILL_MODES.map((item) => (
                          <ToggleGroupItem key={item.value} value={item.value} className="flex-1">
                            {item.icon}
                            {item.label}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>

                      <p className="text-sm text-muted-foreground">
                        {FILL_MODES.find((item) => item.value === flow.fillMode)?.hint}
                      </p>

                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          onClick={() => void flow.analyzeCurrentForm(flow.fillMode)}
                          disabled={
                            flow.isAnalyzing || flow.isApplying || !flow.isHydrated
                          }
                          className="flex-1"
                        >
                          {flow.isAnalyzing ? (
                            <>
                              <Spinner data-icon="inline-start" />
                              Analyzing
                            </>
                          ) : (
                            <>
                              <ScanSearchIcon data-icon="inline-start" />
                              Analyze current form
                            </>
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            void flow.applySuggestions("high-confidence")
                          }
                          disabled={
                            flow.isApplying ||
                            flow.isAnalyzing ||
                            !flow.isHydrated ||
                            flow.highConfidenceCount === 0
                          }
                        >
                          {flow.isApplying && <Spinner data-icon="inline-start" />}
                          Fill high confidence ({flow.highConfidenceCount})
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void flow.applySuggestions("approved")}
                          disabled={
                            flow.isApplying ||
                            flow.isAnalyzing ||
                            !flow.isHydrated ||
                            flow.approvedCount === 0
                          }
                        >
                          {flow.isApplying && <Spinner data-icon="inline-start" />}
                          Fill approved ({flow.approvedCount})
                        </Button>
                      </div>

                      {flow.pendingAiConfirmation && (
                        <Alert>
                          <AlertTitle>Send this form to Gemini?</AlertTitle>
                          <AlertDescription>
                            Analysis sends the field labels and the values already typed on
                            the page to the Gemini API. Sensitive values (government ids,
                            birth date, address, health, EEO data) are withheld
                            automatically.
                          </AlertDescription>
                          <div className="mt-2 flex flex-wrap gap-2">
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => void flow.confirmAiSend()}
                            >
                              Send to Gemini
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={flow.cancelAiSend}
                            >
                              Cancel
                            </Button>
                          </div>
                        </Alert>
                      )}
                    </CardContent>

                    {flow.reviewSummary && (
                      <CardFooter className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm font-medium">
                          {flow.reviewSummary.pageTitle}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {normalizeDomain(flow.reviewSummary.siteUrl)}
                        </span>
                        <Badge variant="secondary">{flow.reviewSummary.ats}</Badge>
                        <Badge>
                          {flow.reviewSummary.totalFieldsDetected} fields detected
                        </Badge>
                      </CardFooter>
                    )}
                  </Card>

                  {flow.reviewSuggestions.length === 0 ? (
                    <Empty>
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <ScanSearchIcon />
                        </EmptyMedia>
                        <EmptyTitle>No suggestions yet</EmptyTitle>
                        <EmptyDescription>
                          Run the analysis on a job application page to see field by field
                          suggestions here.
                        </EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {flow.reviewSuggestions.map((suggestion) => (
                        <li key={suggestion.fieldId}>
                          <SuggestionReviewItem
                            suggestion={suggestion}
                            onUpdate={flow.updateSuggestion}
                            onFocusField={flow.focusFieldOnPage}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </TabsContent>

                <TabsContent value="profile" className="flex flex-col gap-3">
                  <Card>
                    <CardHeader>
                      <CardTitle>Candidate profile</CardTitle>
                      <CardDescription>
                        The CV and links power the profile. Structured fields refine it and
                        survive regeneration.
                      </CardDescription>
                    </CardHeader>

                    <CardContent className="flex flex-col gap-4">
                      <LiveProfileCompleteness form={form} />

                      <Field
                        orientation="horizontal"
                        className="rounded-lg border border-border/60 px-3 py-2"
                      >
                        <FieldContent>
                          <FieldLabel htmlFor="prefer-manual-overrides">
                            Keep manual overrides
                          </FieldLabel>
                          <FieldDescription>
                            Locked fields keep your edits. {lockedFieldCount} locked.
                          </FieldDescription>
                        </FieldContent>
                        <Switch
                          id="prefer-manual-overrides"
                          checked={preferManualOverrides}
                          onCheckedChange={(checked) =>
                            form.setValue("preferManualOverrides", Boolean(checked), {
                              shouldDirty: true,
                            })
                          }
                        />
                      </Field>

                      <Separator />

                      <FieldSet>
                        <FieldLegend variant="label">Onboarding sources</FieldLegend>
                        <ProfileFieldSet groups={SOURCE_GROUPS} form={form} />
                      </FieldSet>
                    </CardContent>

                    <CardFooter className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-muted-foreground">
                        {flow.storageState?.profile.generatedAt
                          ? `Generated ${new Date(
                              flow.storageState.profile.generatedAt,
                            ).toLocaleString()}`
                          : "Never generated"}
                      </span>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void flow.unlockOverrides()}
                          disabled={lockedFieldCount === 0}
                        >
                          Unlock all
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={handleGenerateProfile}
                          disabled={flow.isGeneratingProfile || !flow.isHydrated}
                        >
                          {flow.isGeneratingProfile && (
                            <Spinner data-icon="inline-start" />
                          )}
                          Generate profile
                        </Button>
                        <Button type="submit" size="sm" disabled={!flow.isHydrated}>
                          Save profile
                        </Button>
                      </div>
                    </CardFooter>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>Structured fields</CardTitle>
                      <CardDescription>
                        These values fill matching fields on application forms.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <ProfileFieldSet groups={PROFILE_GROUPS} form={form} />
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle>Local site memory</CardTitle>
                      <CardDescription>
                        Remembers how each site behaved on your last reviewed run.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {history.length === 0 ? (
                        <Empty>
                          <EmptyHeader>
                            <EmptyTitle>No history yet</EmptyTitle>
                            <EmptyDescription>
                              Review and apply a form once to start building site memory.
                            </EmptyDescription>
                          </EmptyHeader>
                        </Empty>
                      ) : (
                        <ul className="flex flex-col gap-1.5">
                          {history.slice(0, 4).map((entry) => (
                            <li
                              key={entry.key}
                              className="flex items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2 text-xs"
                            >
                              <span className="min-w-0 flex-1 truncate font-medium">
                                {entry.domain}
                              </span>
                              <Badge variant="outline">{entry.ats}</Badge>
                              <span className="shrink-0 tabular-nums text-muted-foreground">
                                {entry.totalApplied}/{entry.totalSuggestions} applied
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>

                <TabsContent value="settings" className="flex flex-col gap-3">
                  <Card>
                    <CardHeader>
                      <CardTitle>AI settings</CardTitle>
                      <CardDescription>
                        Everything stays local except requests sent to the AI provider you
                        configure.
                      </CardDescription>
                    </CardHeader>

                    <CardContent className="flex flex-col gap-4">
                      <Field>
                        <FieldLabel htmlFor="ai-provider">AI provider</FieldLabel>
                        <Select
                          items={PROVIDER_ITEMS}
                          value={selectedProvider}
                          onValueChange={(value) => {
                            if (
                              value !== "gemini" &&
                              value !== "openai" &&
                              value !== "ollama"
                            ) {
                              return;
                            }
                            form.setValue("provider", value, { shouldDirty: true });
                            form.setValue(
                              "baseUrl",
                              value === "openai"
                                ? DEFAULT_OPENAI_BASE_URL
                                : value === "ollama"
                                  ? DEFAULT_OLLAMA_BASE_URL
                                  : "",
                              { shouldDirty: true },
                            );
                          }}
                        >
                          <SelectTrigger id="ai-provider" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              {PROVIDER_ITEMS.map((item) => (
                                <SelectItem key={item.value} value={item.value}>
                                  {item.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                        <FieldDescription>
                          Choose the service that generates suggestions and profiles.
                        </FieldDescription>
                      </Field>

                      {selectedProvider !== "ollama" && (
                        <Field>
                          <FieldLabel htmlFor="ai-api-key">
                            {selectedProvider === "openai"
                              ? "OpenAI API key"
                              : "Gemini API key"}
                          </FieldLabel>
                          <Input
                            id="ai-api-key"
                            type="password"
                            autoComplete="off"
                            placeholder="Enter your API key"
                            className="font-mono"
                            {...form.register("apiKey")}
                          />
                          <FieldDescription>
                            {selectedProvider === "openai"
                              ? "Stored locally and only sent to the OpenAI-compatible endpoint you configure."
                              : "Stored locally (profile in chrome.storage.local, API key in session storage when available) and only sent to Google AI."}
                          </FieldDescription>
                        </Field>
                      )}

                      {selectedProvider === "ollama" && (
                        <Alert>
                          <AlertTitle>Ollama runs locally</AlertTitle>
                          <AlertDescription>
                            No API key is needed. Make sure Ollama is running and the
                            model is installed.
                          </AlertDescription>
                        </Alert>
                      )}

                      <Field>
                        <FieldLabel htmlFor="ai-model">AI model</FieldLabel>
                        {selectedProvider === "gemini" ? (
                          <Select
                            items={MODEL_ITEMS}
                            value={model}
                            onValueChange={(value) => {
                              if (typeof value === "string") {
                                form.setValue("model", value, {
                                  shouldDirty: true,
                                });
                              }
                            }}
                          >
                            <SelectTrigger id="ai-model" className="w-full">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectGroup>
                                {MODEL_ITEMS.map((model) => (
                                  <SelectItem key={model.value} value={model.value}>
                                    {model.label}
                                  </SelectItem>
                                ))}
                              </SelectGroup>
                            </SelectContent>
                          </Select>
                        ) : (
                          <Input
                            id="ai-model"
                            placeholder={
                              selectedProvider === "ollama"
                                ? "e.g. llama3.2"
                                : "e.g. gpt-4o-mini"
                            }
                            {...form.register("model")}
                          />
                        )}
                        <FieldDescription>
                          {selectedProvider === "gemini"
                            ? "Recommended: Gemini 2.5 Flash."
                            : selectedProvider === "ollama"
                              ? "Use a model already installed in Ollama."
                              : "Use a model supported by your OpenAI-compatible endpoint."}
                        </FieldDescription>
                      </Field>

                      {selectedProvider !== "gemini" && (
                        <Field>
                          <FieldLabel htmlFor="ai-base-url">API base URL</FieldLabel>
                          <Input
                            id="ai-base-url"
                            placeholder={
                              selectedProvider === "ollama"
                                ? "http://localhost:11434/v1"
                                : "https://api.openai.com/v1"
                            }
                            {...form.register("baseUrl")}
                          />
                          <FieldDescription>
                            {selectedProvider === "ollama"
                              ? "OpenAI-compatible endpoint for your local Ollama server."
                              : "OpenAI-compatible chat completions endpoint."}
                          </FieldDescription>
                        </Field>
                      )}

                      <Field>
                        <FieldLabel htmlFor="custom-prompt">
                          Custom instructions
                        </FieldLabel>
                        <Textarea
                          id="custom-prompt"
                          rows={4}
                          placeholder="e.g. keep answers concise and avoid generic claims."
                          className="text-xs"
                          {...form.register("customPrompt")}
                        />
                      </Field>

                      {!hasCredentials && (
                        <Alert>
                          <AlertTitle>Deterministic rules only</AlertTitle>
                          <AlertDescription>
                            Without an API key the extension still fills fields using
                            your profile and local rules.
                          </AlertDescription>
                        </Alert>
                      )}
                      <DataBackup />
                      <Suspense fallback={<Spinner />}>
                        <StoredAnswers />
                      </Suspense>
                    </CardContent>

                    <CardFooter className="justify-end">
                      <Button type="submit" disabled={!flow.isHydrated}>
                        Save settings
                      </Button>
                    </CardFooter>
                  </Card>
                </TabsContent>
              </div>
            </ScrollArea>
          </Tabs>
        </form>
      </div>

      <Toaster />
    </TooltipProvider>
  );
}