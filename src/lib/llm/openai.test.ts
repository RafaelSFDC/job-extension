import { afterEach, describe, expect, it, vi } from "vitest";

import { OpenAICompatibleLlmProvider } from "./openai";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("OpenAICompatibleLlmProvider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts to the base URL and returns the message content", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: "hello" } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAICompatibleLlmProvider(
      "test-key",
      "gpt-4o-mini",
      "https://api.openai.com/v1",
    );

    await expect(provider.generateText("prompt")).resolves.toBe("hello");

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.openai.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
        body: expect.stringContaining("\"model\":\"gpt-4o-mini\""),
      }),
    );
  });

  it("omits auth for local Ollama", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: "local" } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OpenAICompatibleLlmProvider(
      "",
      "llama3.2",
      "http://localhost:11434/v1",
    );

    await expect(provider.generateText("prompt")).resolves.toBe("local");

    const [, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit & { headers: Record<string, string> },
    ];
    expect(init.headers.Authorization).toBeUndefined();
  });

  it("throws on HTTP errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("bad request", { status: 500 })),
    );

    const provider = new OpenAICompatibleLlmProvider(
      "test-key",
      "gpt-4o-mini",
      "https://api.openai.com/v1",
    );

    await expect(provider.generateText("prompt")).rejects.toThrow(
      "LLM request failed with 500.",
    );
  });
});