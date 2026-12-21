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
});