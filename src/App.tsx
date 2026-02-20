import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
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
  Settings,
  User,
  Wand2,
  Briefcase,
  GraduationCap,
  MapPin,
} from "lucide-react";

const profileSchema = z.object({
  apiKey: z.string().optional(),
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

type ProfileFormValues = z.infer<typeof profileSchema>;

export default function App() {
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStep, setLoadingStep] = useState("");

  const form = useForm({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      apiKey: "",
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
    chrome.storage.local.get(["apiKey", "resume", "personalInfo"], (result) => {
      if (Object.keys(result).length > 0) {
        form.reset({
          apiKey: typeof result.apiKey === "string" ? result.apiKey : "",
          resume: typeof result.resume === "string" ? result.resume : "",
          personalInfo: {
            ...form.getValues().personalInfo,
            ...(typeof result.personalInfo === "object"
              ? result.personalInfo
              : {}),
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
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (!tab?.id) throw new Error("No active tab found");

      chrome.tabs.sendMessage(
        tab.id,
        { action: "SCAN_FOR_FIELDS" },
        async (scanResponse: { fields: any[]; jobDescription: string }) => {
          if (!scanResponse?.fields || scanResponse.fields.length === 0) {
            toast.error("No form fields detected on this page.");
            setIsLoading(false);
            return;
          }

          const { fields, jobDescription } = scanResponse;
          setLoadingStep(`Analyzing ${fields.length} fields...`);

          try {
            const fillResponse = await chrome.runtime.sendMessage({
              action: "FILL_FORM",
              payload: {
                fields,
                resume: values.resume,
                jobDescription,
                personalInfo: values.personalInfo,
                apiKey: values.apiKey,
              },
            });

            if (fillResponse?.success && fillResponse.answers) {
              const answers = fillResponse.answers;
              let filledCount = 0;

              setLoadingStep("Filling form...");
              for (const [fieldId, value] of Object.entries(answers)) {
                if (value !== undefined && tab.id !== undefined) {
                  chrome.tabs.sendMessage(tab.id, {
                    action: "SET_FIELD_VALUE",
                    payload: { fieldId, value: String(value || "") },
                  });
                  filledCount++;
                }
              }

              toast.success(`Done! Filled ${filledCount} fields.`);
            } else {
              throw new Error(
                fillResponse?.error || "AI failed to generate answers.",
              );
            }
          } catch (err: any) {
            console.error("Error during batch fill:", err);
            toast.error("AI Error: " + err.message);
          } finally {
            setIsLoading(false);
          }
        },
      );
    } catch (error: any) {
      toast.error("Error: " + error.message);
      setIsLoading(false);
    }
  };

  return (
    <div className="w-[400px] p-4 bg-background min-h-[500px]">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <Wand2 className="w-5 h-5 text-primary" />
          AI Job Autofill
        </h1>
      </div>

      <form onSubmit={form.handleSubmit(onSave)}>
        <Tabs defaultValue="fill" className="w-full">
          <TabsList className="grid w-full grid-cols-3 mb-4">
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
                  className="w-full h-12 text-lg font-semibold"
                >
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
              <CardContent className="space-y-4 max-h-[420px] overflow-y-auto pr-2 custom-scrollbar">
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
                        <Label className="text-[10px]">
                          GitHub / Portfolio
                        </Label>
                        <Input
                          {...form.register("personalInfo.github")}
                          placeholder="github.com/..."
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
