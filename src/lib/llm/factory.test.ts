import { describe, expect, it } from "vitest";

import { createLlmProvider } from "./factory";

describe("createLlmProvider", () => {
  it("requires an API key", () => {
    expect(() =>
      createLlmProvider({ apiKey: "   ", model: "gemini-2.5-flash" }),
    ).toThrow("An AI API key is required.");
  });

  it("creates the Gemini provider", () => {
    const provider = createLlmProvider({
      apiKey: "test-key",
      model: "gemini-2.5-flash",
    });

    expect(provider.id).toBe("gemini");
  });

  it("creates an OpenAI-compatible provider for OpenAI", () => {
    const provider = createLlmProvider({
      apiKey: "test-key",
      model: "gpt-4o",
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
    });

    expect(provider.id).toBe("openai-compatible");
  });

  it("requires a key for OpenAI", () => {
    expect(() =>
      createLlmProvider({
        apiKey: "",
        model: "gpt-4o",
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
      }),
    ).toThrow("An AI API key is required.");
  });

  it("allows Ollama without an API key", () => {
    const provider = createLlmProvider({
      apiKey: "",
      model: "llama3.2",
      provider: "ollama",
      baseUrl: "http://localhost:11434/v1",
    });

    expect(provider.id).toBe("openai-compatible");
  });
});