import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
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
  Loader2,
  Minimize2,
  Settings,
  User,
  Wand2,
  Briefcase,
  GraduationCap,
  MapPin,
} from "lucide-react";

import { ModeToggle } from "./components/mode-toggle";

const profileSchema = z.object({
  apiKey: z.string().optional(),
  model: z.string().default("gemini-1.5-flash"),
  customPrompt: z.string().optional(),
  resume: z.string().min(1, "Resume is required for autofill"),
  personalInfo: z.object({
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

type ProfileFormValues = z.input<typeof profileSchema>;

type FieldDescriptor = {
  id: string;
  label: string;
  type: string;
  placeholder: string;
};

type ScanFieldsResponse = {
  fields: FieldDescriptor[];
  jobDescription: string;
};

type FillFormResponse = {
  success: boolean;
  answers?: Record<string, unknown>;
  error?: string;
};

const STORAGE_KEYS = [
  "apiKey",
  "model",
  "customPrompt",
  "resume",
  "personalInfo",
];
const DEFAULT_MODEL = "gemini-1.5-flash";

function getActiveTabId() {
  return new Promise<number>((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      const activeTabId = tabs[0]?.id;
      if (!activeTabId) {
        reject(new Error("No active tab found"));
        return;
      }

      resolve(activeTabId);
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

export default function App() {
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStep, setLoadingStep] = useState("");
  const isEmbedded = new URLSearchParams(window.location.search).get("embedded") === "1";

  const form = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      apiKey: "",
      model: DEFAULT_MODEL,
      customPrompt: "",
      resume: "",
      personalInfo: {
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
      } as Record<string, string>,
    },
  });

  useEffect(() => {
    chrome.storage.local.get(STORAGE_KEYS, (result) => {
      if (chrome.runtime.lastError) {
        toast.error(chrome.runtime.lastError.message);
        return;
      }

      if (Object.keys(result).length > 0) {
        form.reset({
          apiKey: typeof result.apiKey === "string" ? result.apiKey : "",
          model: typeof result.model === "string" ? result.model : DEFAULT_MODEL,
          customPrompt:
            typeof result.customPrompt === "string" ? result.customPrompt : "",
          resume: typeof result.resume === "string" ? result.resume : "",
          personalInfo: {
            ...form.getValues().personalInfo,
            ...(typeof result.personalInfo === "object" ? result.personalInfo : {}),
          },
        });
      }
    });
  }, [form]);

  const onSave = (data: ProfileFormValues) => {
    chrome.storage.local.set(data, () => {
      toast.success("Profile and settings saved!");
    });
  };

  const handleAutofill = async () => {
    const values = form.getValues();
    if (!values.apiKey) {
      toast.error("Please enter your Gemini API Key in Settings.");
      return;
    }
    if (!values.resume) {
      toast.error("Please enter your resume content in Profile.");
      return;
    }

    setIsLoading(true);
    setLoadingStep("Scanning page...");

    try {
      const tabId = await getActiveTabId();
      const scanResponse = await sendMessageToTab<ScanFieldsResponse>(tabId, {
        action: "SCAN_FOR_FIELDS",
      });

      if (!scanResponse?.fields?.length) {
        toast.error("No form fields detected on this page.");
        return;
      }

      const { fields, jobDescription } = scanResponse;
      setLoadingStep(`Analyzing ${fields.length} fields...`);

      const fillResponse = await sendRuntimeMessage<FillFormResponse>({
        action: "FILL_FORM",
        payload: {
          fields,
          resume: values.resume,
          jobDescription,
          personalInfo: values.personalInfo,
          apiKey: values.apiKey,
          model: values.model,
          customPrompt: values.customPrompt,
        },
      });

      if (!fillResponse?.success || !fillResponse.answers) {
        throw new Error(fillResponse?.error || "AI failed to generate answers.");
      }

      setLoadingStep("Filling form...");

      const answerEntries = Object.entries(fillResponse.answers).filter(
        ([, value]) => value !== undefined,
      );

      const fillResults: number[] = await Promise.all(
        answerEntries.map(async ([fieldId, value]) => {
          const response = await sendMessageToTab<{ success: boolean }>(tabId, {
            action: "SET_FIELD_VALUE",
            payload: { fieldId, value: String(value ?? "") },
          });

          return response?.success ? 1 : 0;
        }),
      );

      const filledCount = fillResults.reduce((total, current) => total + current, 0);
      toast.success(`Done! Filled ${filledCount} fields.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      console.error("Error during autofill:", error);
      toast.error("Error: " + message);
    } finally {
      setIsLoading(false);
    }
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

  return (
    <div
      className={`bg-background text-foreground ${
        isEmbedded
          ? "h-full min-h-full rounded-[24px] border border-border/60 shadow-2xl"
          : "w-[400px] min-h-[500px]"
      }`}
    >
      <div className="flex items-center justify-between border-b border-border/60 px-4 py-4">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <Wand2 className="h-5 w-5 text-primary" />
            AI Job Autofill
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Resume, AI prompts and one-click autofill in the current tab.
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
        <Tabs defaultValue="fill" className="w-full">
          <TabsList className="mb-4 grid w-full grid-cols-3">
            <TabsTrigger value="fill">Fill</TabsTrigger>
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>

          <TabsContent value="fill">
            <Card>
              <CardHeader>
                <CardTitle>Automatic Fill</CardTitle>
                <CardDescription>
                  Fill all job application fields using Gemini AI.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <Button
                  type="button"
                  onClick={handleAutofill}
                  disabled={isLoading}
                  className="w-full h-12 text-lg font-semibold relative overflow-hidden"
                >
                  {isLoading && (
                    <div
                      className="absolute left-0 bottom-0 h-1 bg-primary-foreground/30 transition-all duration-500 ease-in-out"
                      style={{
                        width: loadingStep.includes("Scanning")
                          ? "30%"
                          : loadingStep.includes("Analyzing")
                            ? "60%"
                            : loadingStep.includes("Filling")
                              ? "90%"
                              : "0%",
                      }}
                    />
                  )}
                  {isLoading ? (
                    <>
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                      {loadingStep}
                    </>
                  ) : (
                    <>
                      <Wand2 className="mr-2 h-5 w-5" />
                      Fill This Form
                    </>
                  )}
                </Button>
                <p className="text-xs text-muted-foreground text-center italic">
                  Tip: Open the job page before clicking fill.
                </p>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="profile" className="space-y-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <User className="w-4 h-4" />
                  Your Profile
                </CardTitle>
              </CardHeader>
              <CardContent
                className={`custom-scrollbar space-y-4 overflow-y-auto pr-2 ${
                  isEmbedded ? "max-h-[500px]" : "max-h-[420px]"
                }`}
              >
                <Accordion type="single" collapsible className="w-full">
                  <AccordionItem value="basics">
                    <AccordionTrigger className="text-xs font-semibold hover:no-underline">
                      <div className="flex items-center gap-2">
                        <User className="w-3 h-3" /> Basic Info
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3 pt-1 px-1">
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Full Name</Label>
                        <Input
                          {...form.register("personalInfo.fullName")}
                          placeholder="John Doe"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="grid gap-1">
                          <Label className="text-[10px]">Email</Label>
                          <Input
                            {...form.register("personalInfo.email")}
                            placeholder="john@example.com"
                          />
                        </div>
                        <div className="grid gap-1">
                          <Label className="text-[10px]">Phone</Label>
                          <Input
                            {...form.register("personalInfo.phone")}
                            placeholder="+1..."
                          />
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>

                  <AccordionItem value="socials">
                    <AccordionTrigger className="text-xs font-semibold hover:no-underline">
                      <div className="flex items-center gap-2">
                        <Settings className="w-3 h-3" /> Links & Socials
                      </div>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3 pt-1 px-1">
                      <div className="grid gap-1">
                        <Label className="text-[10px]">LinkedIn URL</Label>
                        <Input
                          {...form.register("personalInfo.linkedin")}
                          placeholder="linkedin.com/..."
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">GitHub URL</Label>
                        <Input
                          {...form.register("personalInfo.github")}
                          placeholder="github.com/..."
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Portfolio URL</Label>
                        <Input
                          {...form.register("personalInfo.portfolio")}
                          placeholder="portfolio.dev"
                        />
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
                        <Input
                          {...form.register("personalInfo.city")}
                          placeholder="São Paulo"
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">State</Label>
                        <Input
                          {...form.register("personalInfo.state")}
                          placeholder="SP"
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Country</Label>
                        <Input
                          {...form.register("personalInfo.country")}
                          placeholder="Brazil"
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">Zip Code</Label>
                        <Input
                          {...form.register("personalInfo.zipCode")}
                          placeholder="00000-000"
                        />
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
                        <Input
                          {...form.register("personalInfo.currentRole")}
                          placeholder="Software Engineer"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="grid gap-1">
                          <Label className="text-[10px]">Years Exp.</Label>
                          <Input
                            {...form.register("personalInfo.yearsOfExperience")}
                            placeholder="5"
                          />
                        </div>
                        <div className="grid gap-1">
                          <Label className="text-[10px]">Notice Period</Label>
                          <Input
                            {...form.register("personalInfo.noticePeriod")}
                            placeholder="30 days"
                          />
                        </div>
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">
                          Salary Expectation
                        </Label>
                        <Input
                          {...form.register("personalInfo.salaryExpectation")}
                          placeholder="e.g. $5000/mo"
                        />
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
                        <Input
                          {...form.register("personalInfo.highestDegree")}
                          placeholder="Bachelor's in CS"
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">English Level</Label>
                        <Input
                          {...form.register("personalInfo.englishLevel")}
                          placeholder="Fluent"
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label className="text-[10px]">University</Label>
                        <Input
                          {...form.register("personalInfo.university")}
                          placeholder="USP"
                        />
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>

                <div className="grid gap-2 border-t pt-4">
                  <Label className="text-xs font-bold">Full Resume Text</Label>
                  <Textarea
                    {...form.register("resume")}
                    placeholder="Paste your full CV content here..."
                    className="min-h-[120px] resize-none text-xs"
                  />
                  {form.formState.errors.resume && (
                    <p className="text-[10px] text-destructive">
                      {form.formState.errors.resume?.message}
                    </p>
                  )}
                </div>

                <Button
                  type="submit"
                  className="w-full sticky bottom-0 shadow-lg mt-2"
                >
                  Save Profile
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="settings">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm font-medium">
                  <Settings className="w-4 h-4" />
                  API Configuration
                </CardTitle>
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
                    className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <option value="gemini-1.5-flash">
                      Gemini 1.5 Flash (Fast)
                    </option>
                    <option value="gemini-1.5-pro">
                      Gemini 1.5 Pro (Smart)
                    </option>
                    <option value="gemini-2.0-flash">
                      Gemini 2.0 Flash (Fastest)
                    </option>
                  </select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="custom-prompt">
                    Custom Instructions (Optional)
                  </Label>
                  <Textarea
                    id="custom-prompt"
                    placeholder="e.g. Always emphasize my React experience."
                    {...form.register("customPrompt")}
                    className="min-h-[80px] text-xs resize-none"
                  />
                </div>
                <Button type="submit" className="w-full">
                  Save API Key
                </Button>
                <p className="text-[10px] text-muted-foreground">
                  Stored locally. Never shared.
                </p>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </form>
      <Toaster position="bottom-center" richColors />
    </div>
  );
}
