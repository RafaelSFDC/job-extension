import { describe, expect, it, vi } from "vitest";

import { DEFAULT_APP_STATE, type FieldDescriptor } from "../lib/types";
import { dispatchRuntimeMessage, installChromeMock } from "../test/chrome-mock";

// installChromeMock must run before the module under test captures chrome.
const chromeMock = installChromeMock();
const { buildCategoryPrompt, parseItemsFromText, selectTargetFields } =
  await import("./index");
const { generateContentWithTimeout } = await import("../lib/llm/gemini");

function makeField(overrides: Partial<FieldDescriptor> = {}): FieldDescriptor {
  return {
    id: "field-1",
    tagName: "INPUT",
    type: "text",
    name: "field",
    placeholder: "",
    label: "Field",
    required: false,
    context: "",
    group: "",
    componentKind: "input",
    riskLevel: "low",
    currentValue: "",
    ...overrides,
  };
}

const promptInput = {
  profile: DEFAULT_APP_STATE.profile,
  jobDescription: "",
  pageTitle: "Apply",
  siteUrl: "https://jobs.example.com/apply",
  ats: "generic",
  customPrompt: "",
  mode: "ai-full" as const,
};

describe("buildCategoryPrompt", () => {
  it("withholds values of high-risk and sensitive fields", () => {
    const prompt = buildCategoryPrompt(
      "identity",
      [
        makeField({
          id: "ssn",
          label: "Social Security Number",
          riskLevel: "high",
          currentValue: "123-45-6789",
        }),
        makeField({
          id: "address",
          label: "Address",
          currentValue: "1 Secret Street",
        }),
        makeField({
          id: "email",
          label: "Email",
          type: "email",
          currentValue: "me@example.com",
        }),
      ],
      promptInput,
    );

    expect(prompt).not.toContain("123-45-6789");
    expect(prompt).not.toContain("1 Secret Street");
    expect(prompt).toContain("me@example.com");
    expect(prompt.match(/"currentValueWithheld":true/g)).toHaveLength(2);
  });

  it("keeps empty sensitive fields as normal empty values", () => {
    const prompt = buildCategoryPrompt(
      "identity",
      [
        makeField({
          id: "dob",
          label: "Date of birth",
          riskLevel: "high",
          currentValue: "",
        }),
      ],
      { ...promptInput, mode: "ai-empty" },
    );

    const payload = prompt.slice(
      prompt.indexOf("<page_fields>"),
      prompt.indexOf("</page_fields>"),
    );

    expect(payload).not.toContain("currentValueWithheld");
    expect(payload).toContain('"currentValue":""');
  });

  it("bounds long labels, values and option lists", () => {
    const prompt = buildCategoryPrompt(
      "short",
      [
        makeField({
          id: "long",
          label: "L".repeat(300),
          currentValue: "V".repeat(900),
          options: Array.from({ length: 70 }, (_, index) => ({
            value: `option-${index}`,
            text: `Option ${index}`,
          })),
        }),
      ],
      promptInput,
    );

    expect(prompt).not.toContain("L".repeat(201));
    expect(prompt).not.toContain("V".repeat(401));
    expect(prompt).toContain("option-59");
    expect(prompt).not.toContain("option-60");

    // Option value and text are clipped too.
    const longOption = buildCategoryPrompt(
      "short",
      [
        makeField({
          options: [{ value: "O".repeat(300), text: "T".repeat(300) }],
        }),
      ],
      promptInput,
    );
    expect(longOption).not.toContain("O".repeat(101));
    expect(longOption).not.toContain("T".repeat(101));
  });
});

describe("selectTargetFields", () => {
  const fields = [
    makeField({ id: "blank", currentValue: "" }),
    makeField({ id: "filled", currentValue: "typed" }),
    makeField({ id: "password", type: "password", currentValue: "secret" }),
  ];

  it("keeps only blank fields in ai-empty mode", () => {
    expect(selectTargetFields(fields, "ai-empty").map((field) => field.id)).toEqual([
      "blank",
    ]);
  });

  it("keeps filled fields in ai-full mode but never credentials", () => {
    expect(selectTargetFields(fields, "ai-full").map((field) => field.id)).toEqual([
      "blank",
      "filled",
    ]);
  });
});

describe("parseItemsFromText", () => {
  it("parses a bare JSON array", () => {
    expect(parseItemsFromText('[{"fieldId":"a","value":"1"}]')).toEqual([
      { fieldId: "a", value: "1" },
    ]);
  });

  it("parses wrapped suggestions and object maps", () => {
    expect(parseItemsFromText('{"suggestions":[{"fieldId":"a"}]}')).toEqual([
      { fieldId: "a" },
    ]);
    expect(parseItemsFromText('{"fieldId":"a","value":"x"}')).toEqual([
      { fieldId: "fieldId", value: "a" },
      { fieldId: "value", value: "x" },
    ]);
  });

  it("parses JSON surrounded by model prose", () => {
    expect(parseItemsFromText('Here you go:\n[{"fieldId":"a"}]\nThanks')).toEqual([
      { fieldId: "a" },
    ]);
  });

  it("returns an empty list for garbage", () => {
    expect(parseItemsFromText("no json here")).toEqual([]);
  });
});

describe("generateContentWithTimeout", () => {
  it("aborts the request and reports a friendly timeout", async () => {
    vi.useFakeTimers();
    try {
      const generateContent = vi.fn(
        ({ config }: { config: { abortSignal: AbortSignal } }) =>
          new Promise((_resolve, reject) => {
            config.abortSignal.addEventListener("abort", () =>
              reject(new Error("aborted by signal")),
            );
          }),
      );

      const promise = generateContentWithTimeout(
        { models: { generateContent } } as never,
        "model",
        "prompt",
      );
      const assertion = expect(promise).rejects.toThrow("Gemini request timed out.");
      vi.advanceTimersByTime(60_000);
      await assertion;

      expect(generateContent).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears its timer on success", async () => {
    vi.useFakeTimers();
    try {
      const response = { text: "ok" };
      const fakeAi = {
        models: { generateContent: vi.fn(async () => response) },
      };

      await expect(
        generateContentWithTimeout(fakeAi as never, "model", "prompt"),
      ).resolves.toBe(response);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("background message sender validation", () => {
  it("ignores messages from other extensions", () => {
    const [listener] = [...chromeMock.runtimeMessage.listeners];
    const respond = vi.fn();

    const returned = (
      listener as unknown as (
        request: unknown,
        sender: unknown,
        sendResponse: (response?: unknown) => void,
      ) => unknown
    )({ action: "GET_TAB_ID" }, { id: "some-other-extension" }, respond);

    expect(returned).toBe(false);
    expect(respond).not.toHaveBeenCalled();
  });

  it("answers own messages with the sender tab id", () => {
    const [listener] = [...chromeMock.runtimeMessage.listeners];
    const respond = vi.fn();

    (
      listener as unknown as (
        request: unknown,
        sender: unknown,
        sendResponse: (response?: unknown) => void,
      ) => unknown
    )({ action: "GET_TAB_ID" }, { id: "test-extension-id", tab: { id: 42 } }, respond);

    expect(respond).toHaveBeenCalledWith({ tabId: 42 });
  });

  it("rejects an oversized form before any analysis", async () => {
    const response = (await dispatchRuntimeMessage(
      chromeMock.runtimeMessage,
      {
        action: "FILL_FORM",
        payload: {
          fields: Array.from({ length: 251 }, (_, index) =>
            makeField({ id: `field-${index}` }),
          ),
          jobDescription: "",
          pageTitle: "Apply",
          siteUrl: "https://jobs.example.com/apply",
          ats: "generic",
          profile: DEFAULT_APP_STATE.profile,
          settings: { apiKey: "key", model: "gemini-2.5-flash", customPrompt: "" },
          mode: "memory",
        },
      },
      { id: "test-extension-id" },
    )) as { success: boolean; error?: string };

    expect(response.success).toBe(false);
    expect(response.error).toContain("more than 250");
  });

  it("accepts exactly the field limit", async () => {
    const response = (await dispatchRuntimeMessage(
      chromeMock.runtimeMessage,
      {
        action: "FILL_FORM",
        payload: {
          fields: Array.from({ length: 250 }, (_, index) =>
            makeField({ id: `field-${index}` }),
          ),
          jobDescription: "",
          pageTitle: "Apply",
          siteUrl: "https://jobs.example.com/apply",
          ats: "generic",
          profile: DEFAULT_APP_STATE.profile,
          settings: { apiKey: "key", model: "gemini-2.5-flash", customPrompt: "" },
          mode: "memory",
        },
      },
      { id: "test-extension-id" },
    )) as { success: boolean; error?: string };

    expect(response.success).toBe(true);
  });
});
