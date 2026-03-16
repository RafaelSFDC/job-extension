import { GoogleGenerativeAI } from "@google/generative-ai";

type FillFormRequest = {
  action?: string;
  payload?: FillFormPayload;
};

type GenerateProfileRequest = {
  action?: string;
  payload?: GenerateProfilePayload;
};

type FillFormPayload = {
  fields: Array<{
    id: string;
    label: string;
    type: string;
    placeholder: string;
    required?: boolean;
    context?: string;
    options?: Array<{
      value: string;
      text: string;
    }>;
  }>;
  resume: string;
  jobDescription: string;
  personalInfo?: Record<string, string>;
  apiKey: string;
  customPrompt?: string;
  model?: string;
};

type GenerateProfilePayload = {
  resume: string;
  links?: {
    linkedin?: string;
    github?: string;
    portfolio?: string;
  };
  existingProfile?: Record<string, string>;
  customPrompt?: string;
  apiKey: string;
  model?: string;
};

type FillFormResponse = {
  success: boolean;
  answers?: Record<string, unknown>;
  error?: string;
};

type GenerateProfileResponse = {
  success: boolean;
  profile?: Record<string, string>;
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
    request: FillFormRequest | GenerateProfileRequest,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: FillFormResponse | GenerateProfileResponse) => void,
  ) => {
    if (request.action === "FILL_FORM") {
      handleFillForm((request as FillFormRequest).payload).then(sendResponse);
      return true;
    }

    if (request.action === "GENERATE_PROFILE") {
      handleGenerateProfile((request as GenerateProfileRequest).payload).then(
        sendResponse,
      );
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
    const deterministicAnswers = buildDeterministicAnswers(fields, personalInfo);
    const unresolvedFields = fields.filter((field) => !(field.id in deterministicAnswers));

    if (unresolvedFields.length === 0) {
      return { success: true, answers: deterministicAnswers };
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: requestedModel || "gemini-2.5-flash",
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
        unresolvedFields.map((f) => ({
          id: f.id,
          label: f.label,
          type: f.type,
          placeholder: f.placeholder,
          required: Boolean(f.required),
          context: f.context || "",
          options: f.options || [],
        })),
        null,
        2,
      )}

      CRITICAL INSTRUCTIONS:
      1. Analyze the job description to understand company context.
      2. For contact/identity, use Personal Data first.
      3. If a structured profile field is empty, fall back to the Resume and public links context.
      4. For skills/experience, use the Resume plus GitHub/Portfolio context.
      5. Never invent certifications, years, degrees, salary, phone, or email.
      6. If a value is unknown, return an empty string "".
      7. For "Cover Letter" or "Motivation Letter" fields: Write a highly professional, tailored, and engaging cover letter (3-4 paragraphs max) that directly connects the user's resume experience to the core requirements in the job description. Do NOT use generic templates; be specific.
      8. For subjective questions (e.g., "Why work here?"): Craft a concise, compelling response using resume + job info.
      9. FOR CHECKBOXES or RADIOS: If the field is a checkbox/radio, return "true" if the conditions are met (e.g., "Are you authorized to work?" -> true), otherwise "false".
      10. For SELECT fields: Return the exact value or the most appropriate option string.
      11. RETURN ONLY A PURE JSON OBJECT. No markdown, no conversational text.
      12. Keep responses concise when the field appears to be short or single-line.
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
      const parsedAnswers = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      return {
        success: true,
        answers: {
          ...parsedAnswers,
          ...deterministicAnswers,
        },
      };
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

function buildDeterministicAnswers(
  fields: FillFormPayload["fields"],
  personalInfo?: Record<string, string>,
) {
  const answers: Record<string, string> = {};

  for (const field of fields) {
    const fieldText = normalizeFieldText(
      [field.label, field.placeholder, field.context, field.type].join(" "),
    );

    let value = "";

    if (includesAny(fieldText, ["full name", "your name", "candidate name"])) {
      value = personalInfo?.fullName || "";
    } else if (includesAny(fieldText, ["first name", "given name"])) {
      value = extractNamePart(personalInfo?.fullName, "first");
    } else if (includesAny(fieldText, ["last name", "family name", "surname"])) {
      value = extractNamePart(personalInfo?.fullName, "last");
    } else if (includesAny(fieldText, ["email", "e-mail"])) {
      value = personalInfo?.email || "";
    } else if (includesAny(fieldText, ["phone", "mobile", "cell"])) {
      value = personalInfo?.phone || "";
    } else if (includesAny(fieldText, ["linkedin"])) {
      value = personalInfo?.linkedin || "";
    } else if (includesAny(fieldText, ["github"])) {
      value = personalInfo?.github || "";
    } else if (includesAny(fieldText, ["portfolio", "website", "personal site"])) {
      value = personalInfo?.portfolio || "";
    } else if (includesAny(fieldText, ["current role", "current title", "job title"])) {
      value = personalInfo?.currentRole || "";
    } else if (includesAny(fieldText, ["years of experience", "years experience"])) {
      value = personalInfo?.yearsOfExperience || "";
    } else if (includesAny(fieldText, ["salary expectation", "salary expected", "desired salary"])) {
      value = personalInfo?.salaryExpectation || "";
    } else if (includesAny(fieldText, ["notice period"])) {
      value = personalInfo?.noticePeriod || "";
    } else if (includesAny(fieldText, ["highest degree", "degree"])) {
      value = personalInfo?.highestDegree || "";
    } else if (includesAny(fieldText, ["university", "college", "school"])) {
      value = personalInfo?.university || "";
    } else if (includesAny(fieldText, ["english level", "english proficiency"])) {
      value = personalInfo?.englishLevel || "";
    } else if (includesAny(fieldText, ["city"])) {
      value = personalInfo?.city || "";
    } else if (includesAny(fieldText, ["state", "province", "region"])) {
      value = personalInfo?.state || "";
    } else if (includesAny(fieldText, ["country"])) {
      value = personalInfo?.country || "";
    } else if (includesAny(fieldText, ["zip", "postal code"])) {
      value = personalInfo?.zipCode || "";
    }

    if (!value && isBinaryField(fieldText, field.type)) {
      const binaryValue = inferBinaryAnswer(fieldText);
      if (binaryValue !== null) {
        value = binaryValue;
      }
    }

    if (!value) {
      continue;
    }

    answers[field.id] = mapValueToFieldOption(field, value);
  }

  return answers;
}

function normalizeFieldText(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function includesAny(text: string, candidates: string[]) {
  return candidates.some((candidate) => text.includes(candidate));
}

function extractNamePart(fullName = "", part: "first" | "last") {
  const tokens = fullName.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "";
  return part === "first" ? tokens[0] : tokens.slice(1).join(" ") || tokens[0];
}

function isBinaryField(fieldText: string, fieldType: string) {
  return (
    fieldType === "checkbox" ||
    fieldType === "radio" ||
    includesAny(fieldText, [
      "authorized to work",
      "require sponsorship",
      "need sponsorship",
      "legally authorized",
      "work authorization",
      "visa sponsorship",
      "over 18",
      "terms",
      "privacy policy",
    ])
  );
}

function inferBinaryAnswer(fieldText: string) {
  if (includesAny(fieldText, ["require sponsorship", "need sponsorship", "visa sponsorship"])) {
    return "false";
  }

  if (
    includesAny(fieldText, [
      "authorized to work",
      "legally authorized",
      "work authorization",
      "over 18",
      "terms",
      "privacy policy",
    ])
  ) {
    return "true";
  }

  return null;
}

function mapValueToFieldOption(
  field: FillFormPayload["fields"][number],
  value: string,
) {
  if (!field.options?.length) {
    return value;
  }

  const normalizedValue = normalizeFieldText(value);
  const matchedOption = field.options.find((option) => {
    const optionValue = normalizeFieldText(option.value);
    const optionText = normalizeFieldText(option.text);

    return (
      optionValue === normalizedValue ||
      optionText === normalizedValue ||
      optionText.includes(normalizedValue) ||
      normalizedValue.includes(optionText)
    );
  });

  return matchedOption?.value || matchedOption?.text || value;
}

async function handleGenerateProfile(
  payload?: GenerateProfilePayload,
): Promise<GenerateProfileResponse> {
  if (!payload) {
    return { success: false, error: "Missing profile payload." };
  }

  const { resume, links, existingProfile, customPrompt, apiKey, model } = payload;

  if (!resume.trim()) {
    return { success: false, error: "Resume is required to generate the profile." };
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const profileModel = genAI.getGenerativeModel({
      model: model || "gemini-2.5-flash",
    });

    const prompt = `
      You are an expert recruiting profile parser.
      Convert the user's raw career data into a structured profile JSON for job application autofill.

      Raw sources:
      Resume:
      ${resume}

      LinkedIn:
      ${links?.linkedin || "N/A"}

      GitHub:
      ${links?.github || "N/A"}

      Portfolio:
      ${links?.portfolio || "N/A"}

      Existing structured profile:
      ${JSON.stringify(existingProfile || {}, null, 2)}

      Return ONLY a JSON object with these exact string keys:
      {
        "fullName": "",
        "email": "",
        "phone": "",
        "linkedin": "",
        "github": "",
        "portfolio": "",
        "city": "",
        "state": "",
        "country": "",
        "zipCode": "",
        "currentRole": "",
        "yearsOfExperience": "",
        "salaryExpectation": "",
        "noticePeriod": "",
        "highestDegree": "",
        "university": "",
        "englishLevel": ""
      }

      Rules:
      1. Prefer explicit facts from the resume or existing structured profile.
      2. Keep existing values when the source material is ambiguous.
      3. Never invent email, phone, salary, visa status, or location details.
      4. If unknown, return an empty string.
      5. "yearsOfExperience" must be a short plain string like "5" or "3+".
      6. "currentRole" should be the candidate's most recent or strongest title.
      7. Return only pure JSON. No markdown.
      ${customPrompt ? `\n      Additional user instructions:\n      ${customPrompt}\n` : ""}
    `;

    const result = await profileModel.generateContent(prompt);
    const response = await result.response;
    const text = response.text().trim();
    const jsonMatch = text.match(/\{[\s\S]*\}/);

    if (!jsonMatch) {
      throw new Error("AI response did not contain a valid JSON object.");
    }

    const parsedProfile = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    const normalizedProfile = Object.fromEntries(
      Object.entries(parsedProfile).map(([key, value]) => [key, String(value ?? "")]),
    );

    return { success: true, profile: normalizedProfile };
  } catch (error) {
    console.error("Gemini profile generation error:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown Gemini error",
    };
  }
}
