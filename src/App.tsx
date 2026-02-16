import React, { useEffect, useState } from "react";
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
import { Toaster } from "./components/ui/sonner";
import { toast } from "sonner";
import { Loader2, Settings, User, Wand2 } from "lucide-react";

export default function App() {
  const [apiKey, setApiKey] = useState("");
  const [resume, setResume] = useState("");
  const [personalInfo, setPersonalInfo] = useState({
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
    currentCompany: "",
    yearsOfExperience: "",
    salaryExpectation: "",
    noticePeriod: "",
    highestDegree: "",
    university: "",
    englishLevel: "",
  });
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    chrome.storage.local.get(
      ["apiKey", "resume", "personalInfo"],
      (result: { apiKey?: string; resume?: string; personalInfo?: any }) => {
        if (result.apiKey) setApiKey(result.apiKey);
        if (result.resume) setResume(result.resume);
        if (result.personalInfo) setPersonalInfo(result.personalInfo);
      },
    );
  }, []);

  const saveSettings = () => {
    chrome.storage.local.set({ apiKey, resume, personalInfo }, () => {
      toast.success("Profile and settings saved!");
    });
  };

  const handleAutofill = async () => {
    if (!apiKey) {
      toast.error("Please enter your Gemini API Key in Settings.");
      return;
    }
    if (!resume) {
      toast.error("Please enter your resume content in Profile.");
      return;
    }

    setIsLoading(true);
    try {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (!tab?.id) throw new Error("No active tab found");

      // 1. Scan fields AND Job Description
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
          toast.info(`Scanning job... Found ${fields.length} fields.`);

          // 2. Batch fill with AI
          try {
            const fillResponse = await chrome.runtime.sendMessage({
              action: "FILL_FORM",
              payload: { fields, resume, jobDescription, personalInfo, apiKey },
            });

            if (fillResponse?.success && fillResponse.answers) {
              const answers = fillResponse.answers;
              let filledCount = 0;

              for (const [fieldId, value] of Object.entries(answers)) {
                if (value && tab.id !== undefined) {
                  chrome.tabs.sendMessage(tab.id, {
                    action: "SET_FIELD_VALUE",
                    payload: { fieldId, value },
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
                Fill all job application fields on the current page using Gemini
                AI.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <Button
                onClick={handleAutofill}
                disabled={isLoading}
                className="w-full h-12 text-lg font-semibold"
              >
                {isLoading ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Analyzing Form...
                  </>
                ) : (
                  <>
                    <Wand2 className="mr-2 h-5 w-5" />
                    Fill This Form
                  </>
                )}
              </Button>
              <p className="text-xs text-muted-foreground text-center italic">
                Tips: Open the job application page before clicking fill.
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="profile">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm font-medium">
                <User className="w-4 h-4" />
                User Profile
              </CardTitle>
              <CardDescription>
                Your detailed info to help Gemini fill applications.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 max-h-[400px] overflow-y-auto pr-2 custom-scrollbar">
              <div className="grid gap-3">
                <div className="grid gap-1">
                  <Label htmlFor="fullName" className="text-xs">
                    Full Name
                  </Label>
                  <Input
                    id="fullName"
                    placeholder="John Doe"
                    value={personalInfo.fullName}
                    onChange={(e) =>
                      setPersonalInfo({
                        ...personalInfo,
                        fullName: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="email" className="text-xs">
                      Email
                    </Label>
                    <Input
                      id="email"
                      placeholder="john@example.com"
                      value={personalInfo.email}
                      onChange={(e) =>
                        setPersonalInfo({
                          ...personalInfo,
                          email: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="phone" className="text-xs">
                      Phone
                    </Label>
                    <Input
                      id="phone"
                      placeholder="+1 234..."
                      value={personalInfo.phone}
                      onChange={(e) =>
                        setPersonalInfo({
                          ...personalInfo,
                          phone: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="linkedin" className="text-xs">
                    LinkedIn URL
                  </Label>
                  <Input
                    id="linkedin"
                    placeholder="linkedin.com/in/..."
                    value={personalInfo.linkedin}
                    onChange={(e) =>
                      setPersonalInfo({
                        ...personalInfo,
                        linkedin: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="github" className="text-xs">
                    GitHub/Portfolio
                  </Label>
                  <Input
                    id="github"
                    placeholder="github.com/..."
                    value={personalInfo.github}
                    onChange={(e) =>
                      setPersonalInfo({
                        ...personalInfo,
                        github: e.target.value,
                      })
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="city" className="text-xs">
                      City
                    </Label>
                    <Input
                      id="city"
                      placeholder="São Paulo"
                      value={personalInfo.city}
                      onChange={(e) =>
                        setPersonalInfo({
                          ...personalInfo,
                          city: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="state" className="text-xs">
                      State/Province
                    </Label>
                    <Input
                      id="state"
                      placeholder="SP"
                      value={personalInfo.state}
                      onChange={(e) =>
                        setPersonalInfo({
                          ...personalInfo,
                          state: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="country" className="text-xs">
                      Country
                    </Label>
                    <Input
                      id="country"
                      placeholder="Brazil"
                      value={personalInfo.country}
                      onChange={(e) =>
                        setPersonalInfo({
                          ...personalInfo,
                          country: e.target.value,
                        })
                      }
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="zipCode" className="text-xs">
                      Zip Code
                    </Label>
                    <Input
                      id="zipCode"
                      placeholder="00000-000"
                      value={personalInfo.zipCode}
                      onChange={(e) =>
                        setPersonalInfo({
                          ...personalInfo,
                          zipCode: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>
                <div className="border-t pt-2 mt-2">
                  <h3 className="text-xs font-bold mb-2">Professional Info</h3>
                  <div className="grid gap-3">
                    <div className="grid gap-1">
                      <Label htmlFor="currentRole" className="text-xs">
                        Current Role
                      </Label>
                      <Input
                        id="currentRole"
                        placeholder="Software Engineer"
                        value={personalInfo.currentRole}
                        onChange={(e) =>
                          setPersonalInfo({
                            ...personalInfo,
                            currentRole: e.target.value,
                          })
                        }
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="grid gap-1">
                        <Label htmlFor="yearsOfExperience" className="text-xs">
                          Years of Exp.
                        </Label>
                        <Input
                          id="yearsOfExperience"
                          placeholder="5"
                          value={personalInfo.yearsOfExperience}
                          onChange={(e) =>
                            setPersonalInfo({
                              ...personalInfo,
                              yearsOfExperience: e.target.value,
                            })
                          }
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label htmlFor="noticePeriod" className="text-xs">
                          Notice Period
                        </Label>
                        <Input
                          id="noticePeriod"
                          placeholder="30 days"
                          value={personalInfo.noticePeriod}
                          onChange={(e) =>
                            setPersonalInfo({
                              ...personalInfo,
                              noticePeriod: e.target.value,
                            })
                          }
                        />
                      </div>
                    </div>
                    <div className="grid gap-1">
                      <Label htmlFor="salaryExpectation" className="text-xs">
                        Salary Expectation
                      </Label>
                      <Input
                        id="salaryExpectation"
                        placeholder="$5000/month or R$ 10.000"
                        value={personalInfo.salaryExpectation}
                        onChange={(e) =>
                          setPersonalInfo({
                            ...personalInfo,
                            salaryExpectation: e.target.value,
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
                <div className="border-t pt-2 mt-2">
                  <h3 className="text-xs font-bold mb-2">
                    Education & Languages
                  </h3>
                  <div className="grid gap-3">
                    <div className="grid gap-2">
                      <div className="grid gap-1">
                        <Label htmlFor="highestDegree" className="text-xs">
                          Highest Degree
                        </Label>
                        <Input
                          id="highestDegree"
                          placeholder="Bachelor's in CS"
                          value={personalInfo.highestDegree}
                          onChange={(e) =>
                            setPersonalInfo({
                              ...personalInfo,
                              highestDegree: e.target.value,
                            })
                          }
                        />
                      </div>
                      <div className="grid gap-1">
                        <Label htmlFor="englishLevel" className="text-xs">
                          English Level
                        </Label>
                        <Input
                          id="englishLevel"
                          placeholder="Advanced / Fluent"
                          value={personalInfo.englishLevel}
                          onChange={(e) =>
                            setPersonalInfo({
                              ...personalInfo,
                              englishLevel: e.target.value,
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="cv" className="text-xs font-semibold">
                    Full Resume / CV Text
                  </Label>
                  <Textarea
                    id="cv"
                    placeholder="Paste your full CV here..."
                    className="min-h-[150px] resize-none text-xs"
                    value={resume}
                    onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                      setResume(e.target.value)
                    }
                  />
                </div>
              </div>
              <Button
                onClick={saveSettings}
                className="w-full sticky bottom-0 shadow-lg"
              >
                Save All Profile Data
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
                  value={apiKey}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    setApiKey(e.target.value)
                  }
                />
              </div>
              <Button onClick={saveSettings} className="w-full">
                Save API Key
              </Button>
              <p className="text-[10px] text-muted-foreground">
                Your API key is stored locally in your browser and never sent to
                our servers.
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
      <Toaster position="bottom-center" />
    </div>
  );
}
