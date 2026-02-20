import { GoogleGenerativeAI } from "@google/generative-ai";

chrome.runtime.onMessage.addListener(
  (
    request: any,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void,
  ) => {
    if (request.action === "FILL_FORM") {
      handleFillForm(request.payload).then(sendResponse);
      return true;
    }
  },
);

async function handleFillForm(payload: {
  fields: any[];
  resume: string;
  jobDescription: string;
  personalInfo: any;
  apiKey: string;
}) {
  const { fields, resume, jobDescription, personalInfo, apiKey } = payload;

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    // Using gemini-1.5-flash as it is highly reliable for JSON extraction
    const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });

    const prompt = `
      You are an expert Job Application Assistant. 
      Your task is to provide values for form fields based on the user's resume, personal data, and the job description.

      User Personal Data:
      Full Name: ${personalInfo?.fullName || "N/A"}
      Email: ${personalInfo?.email || "N/A"}
      Phone: ${personalInfo?.phone || "N/A"}
      Location: ${personalInfo?.city || "N/A"}, ${personalInfo?.state || "N/A"}, ${personalInfo?.country || "N/A"} (${personalInfo?.zipCode || "N/A"})
      LinkedIn: ${personalInfo?.linkedin || "N/A"}
      GitHub/Portfolio: ${personalInfo?.github || "N/A"}

      Professional Context:
      Current Role: ${personalInfo?.currentRole || "N/A"}
      Years of Experience: ${personalInfo?.yearsOfExperience || "N/A"}
      Salary Expectation: ${personalInfo?.salaryExpectation || "N/A"}
      Notice Period: ${personalInfo?.noticePeriod || "N/A"}
      Highest Degree: ${personalInfo?.highestDegree || "N/A"}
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
      4. For subjective questions (e.g., "Why work here?"), craft a concise (max 3 sentences), compelling response using resume + job info.
      5. FOR CHECKBOXES or RADIOS: If the field is a checkbox/radio, return "true" if the conditions are met (e.g., "Are you authorized to work?" -> true), otherwise "false".
      6. For SELECT fields: Return the exact value or the most appropriate option string.
      7. RETURN ONLY A PURE JSON OBJECT. No markdown, no conversational text.
      8. If a value is unknown, return an empty string "".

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
    } catch (parseError) {
      console.error("Failed to parse extracted JSON:", jsonMatch[0]);
      return { success: false, error: "AI returned invalid JSON structure" };
    }
  } catch (error: any) {
    console.error("Gemini API Error:", error);
    return { success: false, error: error.message };
  }
}
