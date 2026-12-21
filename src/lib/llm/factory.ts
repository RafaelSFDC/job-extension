import { DEFAULT_MODEL, type ExtensionSettings } from "../types";
import { createGeminiProvider } from "./gemini";
import type { LlmProvider } from "./types";

export function createLlmProvider(
  settings: Pick<ExtensionSettings, "apiKey" | "model">,
): LlmProvider {
  if (!settings.apiKey.trim()) {
    throw new Error("An AI API key is required.");
  }

  return createGeminiProvider(settings.apiKey, settings.model || DEFAULT_MODEL);
}