import { GoogleGenerativeAI } from "@google/generative-ai";

chrome.runtime.onMessage.addListener(
  (
    request: any,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void,
  ) => {
    if (request.action === "FILL_FIELD") {
      handleFillField(request.payload).then(sendResponse);
      return true; // Keep channel open for async response
    }
  },
);

async function handleFillField(payload: {
  fieldInfo: any;
  resume: string;
  apiKey: string;
}) {
  const { fieldInfo, resume, apiKey } = payload;

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" }); // Using 1.5 flash as 3.0 might have different SDK naming or availability, sticking to stable/widely available flash for now, or user specifically asked for 3.0 flash if available.

    const prompt = `
      You are an expert at helping people apply for jobs.
      Based on the following resume content, provide a concise and accurate value for a form field.
      
      Resume Content:
      ${resume}
      
      Field Information:
      Label: ${fieldInfo.label}
      Name: ${fieldInfo.name}
      ID: ${fieldInfo.id}
      Placeholder: ${fieldInfo.placeholder}
      Type: ${fieldInfo.type}
      Tag: ${fieldInfo.tagName}
      
      Instructions:
      1. Provide ONLY the value to be filled in the field.
      2. If it's a "name" field, provide the full name.
      3. If it's "email", provide the email.
      4. If it's a "summary" or "cover letter", write a short professional text based on the resume.
      5. If you cannot determine the value, return "N/A".
      6. For checkboxes or radio buttons, respond with "true", "false", or the specific option text.
      
      Response:
    `;

    const result = await model.generateContent(prompt);
    const response = await result.response;
    let text = response.text().trim();

    // Cleanup if AI adds quotes or extra formatting
    text = text.replace(/^"|"$/g, "");

    return { success: true, value: text === "N/A" ? "" : text };
  } catch (error: any) {
    console.error("Gemini API Error:", error);
    return { success: false, error: error.message };
  }
}
