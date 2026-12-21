import type { LlmGenerateOptions, LlmProvider } from "./types";

const REQUEST_TIMEOUT_MS = 60_000;

export class OpenAICompatibleLlmProvider implements LlmProvider {
  readonly id = "openai-compatible";

  private readonly apiKey: string;
  private readonly modelId: string;
  private readonly baseUrl: string;

  constructor(apiKey: string, modelId: string, baseUrl: string) {
    this.apiKey = apiKey;
    this.modelId = modelId;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async generateText(prompt: string, options: LlmGenerateOptions = {}) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: options.model ?? this.modelId,
          messages: [{ role: "user", content: prompt }],
          temperature: options.temperature ?? 0.2,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`LLM request failed with ${response.status}.`);
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = payload.choices?.[0]?.message?.content;

      if (!text) {
        throw new Error("LLM response did not contain content.");
      }

      return text;
    } catch (error) {
      if (controller.signal.aborted) throw new Error("LLM request timed out.");
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }
}