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
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    chrome.storage.local.get(
      ["apiKey", "resume"],
      (result: { apiKey?: string; resume?: string }) => {
        if (result.apiKey) setApiKey(result.apiKey);
        if (result.resume) setResume(result.resume);
      },
    );
  }, []);

  const saveSettings = () => {
    chrome.storage.local.set({ apiKey, resume }, () => {
      toast.success("Settings saved successfully!");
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

      // Scan fields
      chrome.tabs.sendMessage(
        tab.id,
        { action: "SCAN_FOR_FIELDS" },
        async (response: { fields: any[] }) => {
          if (!response?.fields) {
            toast.error("No form fields detected on this page.");
            setIsLoading(false);
            return;
          }

          const fields = response.fields;
          toast.info(`Detected ${fields.length} fields. Starting AI fill...`);

          for (const field of fields) {
            try {
              const fillResponse = await chrome.runtime.sendMessage({
                action: "FILL_FIELD",
                payload: { fieldInfo: field, resume, apiKey },
              });

              if (fillResponse?.success && tab.id !== undefined) {
                chrome.tabs.sendMessage(tab.id, {
                  action: "SET_FIELD_VALUE",
                  payload: { fieldId: field.id, value: fillResponse.value },
                });
              }
            } catch (err) {
              console.error(`Error filling field ${field.label}:`, err);
            }
          }

          toast.success("Autofill completed!");
          setIsLoading(false);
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
                Resume Content
              </CardTitle>
              <CardDescription>
                Paste your full resume or key information here. This will be
                used to answer form questions.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Textarea
                placeholder="Paste your CV here..."
                className="min-h-[200px] resize-none"
                value={resume}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) =>
                  setResume(e.target.value)
                }
              />
              <Button
                onClick={saveSettings}
                variant="outline"
                className="w-full"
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
