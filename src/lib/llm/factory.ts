import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_MODEL,
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  type ExtensionSettings,
} from "../types";
import { createGeminiProvider } from "./gemini";
import { OpenAICompatibleLlmProvider } from "./openai";
import type { LlmProvider } from "./types";

export function createLlmProvider(
  settings: Pick<
    ExtensionSettings,
    "apiKey" | "model" | "provider" | "baseUrl"
  >,
): LlmProvider {
  const provider = settings.provider ?? DEFAULT_AI_PROVIDER;
  const apiKey = settings.apiKey.trim();

  if (provider !== "ollama" && !apiKey) {
    throw new Error("An AI API key is required.");
  }

  if (provider === "openai") {
    return new OpenAICompatibleLlmProvider(
      apiKey,
      settings.model || DEFAULT_OPENAI_MODEL,
      settings.baseUrl || DEFAULT_OPENAI_BASE_URL,
    );
  }

  if (provider === "ollama") {
    return new OpenAICompatibleLlmProvider(
      "",
      settings.model || DEFAULT_OLLAMA_MODEL,
      settings.baseUrl || DEFAULT_OLLAMA_BASE_URL,
    );
  }

  return createGeminiProvider(apiKey, settings.model || DEFAULT_MODEL);
}