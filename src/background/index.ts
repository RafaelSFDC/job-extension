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
    // User specifically asked for 3.0, but using 2.0 Flash as the most advanced available Flash model.
    const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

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

      Instructions:
      1. Analyze the job description to understand company context.
      2. Use Personal Data for contact/identity fields.
      3. Use the Resume for experience, skills, and summary fields.
      4. For subjective questions (e.g., "Why do you want to work here?"), use both resume and job description to craft a compelling, concise response.
      5. Return ONLY a JSON object mapping the field ID to its value.
      6. If a value is unknown, return an empty string for that field.

      Response (JSON only):
    `;

    const result = await model.generateContent(prompt);
    const response = await result.response;
    let text = response.text().trim();

    // Remove markdown code blocks if present
    text = text.replace(/```json\n?|\n?```/g, "");

    try {
      const parsedAnswers = JSON.parse(text);
      return { success: true, answers: parsedAnswers };
    } catch (parseError) {
      console.error("Failed to parse AI response:", text);
      return { success: false, error: "AI returned invalid JSON" };
    }
  } catch (error: any) {
    console.error("Gemini API Error:", error);
    // Fallback to 1.5-flash if 2.0 is not available/authorized
    if (error.message.includes("404") || error.message.includes("not found")) {
      return handleFillForm15(payload);
    }
    return { success: false, error: error.message };
  }
}

async function handleFillForm15(payload: {
  fields: any[];
  resume: string;
  jobDescription: string;
  apiKey: string;
}) {
  const { fields, resume, jobDescription, apiKey } = payload;
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: "gemini-3.0-flash-preview" });

  const prompt = `
      Provide JSON values for these fields: ${JSON.stringify(fields)} 
      Resume: ${resume.substring(0, 2000)}
      Job Description: ${jobDescription.substring(0, 2000)}
      
      Return ONLY a JSON object mapping the field ID to its value.
    `;

  try {
    const result = await model.generateContent(prompt);
    const text = (await result.response)
      .text()
      .trim()
      .replace(/```json\n?|\n?```/g, "");
    return { success: true, answers: JSON.parse(text) };
  } catch (e) {
    return { success: false, error: "Both models failed." };
  }
}
