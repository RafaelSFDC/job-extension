import { GoogleGenerativeAI } from "@google/generative-ai";

type FillFormRequest = {
  action?: string;
  payload?: FillFormPayload;
};

type FillFormPayload = {
  fields: Array<{
    id: string;
    label: string;
    type: string;
    placeholder: string;
  }>;
  resume: string;
  jobDescription: string;
  personalInfo?: Record<string, string>;
  apiKey: string;
  customPrompt?: string;
  model?: string;
};

type FillFormResponse = {
  success: boolean;
  answers?: Record<string, unknown>;
  error?: string;
};

chrome.action.onClicked.addListener((tab) => {
  if (!tab.id) return;

  chrome.tabs.sendMessage(tab.id, { action: "TOGGLE_OVERLAY_WIDGET" }, () => {
    if (chrome.runtime.lastError) {
      console.warn("Unable to toggle overlay widget:", chrome.runtime.lastError.message);
    }
  });
});

chrome.runtime.onMessage.addListener(
  (
    request: FillFormRequest,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: FillFormResponse) => void,
  ) => {
    if (request.action === "FILL_FORM") {
      handleFillForm(request.payload).then(sendResponse);
      return true;
    }

    return false;
  },
);

async function handleFillForm(payload?: FillFormPayload): Promise<FillFormResponse> {
  if (!payload) {
    return { success: false, error: "Missing form payload." };
  }

  const {
    fields,
    resume,
    jobDescription,
    personalInfo,
    apiKey,
    customPrompt,
    model: requestedModel,
  } = payload;

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: requestedModel || "gemini-1.5-flash",
    });

    const prompt = `
      You are an expert Job Application Assistant. 
      Your task is to provide values for form fields based on the user's resume, personal data, and the job description.

      User Personal Data:
      Full Name: ${personalInfo?.fullName || "N/A"}
      Email: ${personalInfo?.email || "N/A"}
      Phone: ${personalInfo?.phone || "N/A"}
      Location: ${personalInfo?.city || "N/A"}, ${personalInfo?.state || "N/A"}, ${personalInfo?.country || "N/A"} (${personalInfo?.zipCode || "N/A"})
      LinkedIn: ${personalInfo?.linkedin || "N/A"}
      GitHub: ${personalInfo?.github || "N/A"}
      Portfolio: ${personalInfo?.portfolio || "N/A"}

      Professional Context:
      Current Role: ${personalInfo?.currentRole || "N/A"}
      Years of Experience: ${personalInfo?.yearsOfExperience || "N/A"}
      Salary Expectation: ${personalInfo?.salaryExpectation || "N/A"}
      Notice Period: ${personalInfo?.noticePeriod || "N/A"}
      Highest Degree: ${personalInfo?.highestDegree || "N/A"}
      University: ${personalInfo?.university || "N/A"}
      English Level: ${personalInfo?.englishLevel || "N/A"}

      User Resume:
      ${resume}

      Job Description:
      ${jobDescription}

      Form Fields to fill:
      ${JSON.stringify(
        fields.map((f) => ({
          id: f.id,
          label: f.label,
          type: f.type,
          placeholder: f.placeholder,
        })),
        null,
        2,
      )}

      CRITICAL INSTRUCTIONS:
      1. Analyze the job description to understand company context.
      2. For contact/identity, use Personal Data.
      3. For skills/experience, use the Resume.
      4. For "Cover Letter" or "Motivation Letter" fields: Write a highly professional, tailored, and engaging cover letter (3-4 paragraphs max) that directly connects the user's resume experience to the core requirements in the job description. Do NOT use generic templates; be specific.
      5. For subjective questions (e.g., "Why work here?"): Craft a concise, compelling response using resume + job info.
      6. FOR CHECKBOXES or RADIOS: If the field is a checkbox/radio, return "true" if the conditions are met (e.g., "Are you authorized to work?" -> true), otherwise "false".
      7. For SELECT fields: Return the exact value or the most appropriate option string.
      8. RETURN ONLY A PURE JSON OBJECT. No markdown, no conversational text.
      9. If a value is unknown, return an empty string "".
      ${customPrompt ? `\n      User's Custom Instructions (HIGHEST PRIORITY):\n      ${customPrompt}\n` : ""}

      Mapping Output (JSON):
    `;

    const result = await model.generateContent(prompt);
    const response = await result.response;
    const text = response.text().trim();

    // Enhanced Robust Parsing: Extract first valid JSON object found in text
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("AI response did not contain a valid JSON object.");
    }

    try {
      const parsedAnswers = JSON.parse(jsonMatch[0]);
      return { success: true, answers: parsedAnswers };
    } catch {
      console.error("Failed to parse extracted JSON:", jsonMatch[0]);
      return { success: false, error: "AI returned invalid JSON structure" };
    }
  } catch (error) {
    console.error("Gemini API Error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown Gemini error",
    };
  }
}
