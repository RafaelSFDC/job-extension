import { GoogleGenAI } from "@google/genai";

import type { LlmGenerateOptions, LlmProvider } from "./types";

const REQUEST_TIMEOUT_MS = 60_000;

export async function generateContentWithTimeout(
  ai: GoogleGenAI,
  modelId: string,
  prompt: string,
  options: LlmGenerateOptions = {},
) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    return await ai.models.generateContent({
      model: options.model ?? modelId,
      contents: prompt,
      config: {
        temperature: options.temperature ?? 0.2,
        responseMimeType: "application/json",
        abortSignal: controller.signal,
      },
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("Gemini request timed out.");
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export class GeminiLlmProvider implements LlmProvider {
  readonly id = "gemini";

  private readonly ai: GoogleGenAI;
  private readonly modelId: string;

  constructor(apiKey: string, modelId: string) {
    this.ai = new GoogleGenAI({ apiKey });
    this.modelId = modelId;
  }

  async generateText(prompt: string, options: LlmGenerateOptions = {}) {
    const response = await generateContentWithTimeout(
      this.ai,
      this.modelId,
      prompt,
      options,
    );
    return response.text ?? "";
  }
}

export function createGeminiProvider(
  apiKey: string,
  modelId: string,
): LlmProvider {
  return new GeminiLlmProvider(apiKey, modelId);
}