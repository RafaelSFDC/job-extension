import { describe, expect, it, vi } from "vitest";

import { DEFAULT_APP_STATE, type FieldDescriptor } from "../lib/types";
import { installChromeMock } from "../test/chrome-mock";

// installChromeMock must run before the module under test captures chrome.
const chromeMock = installChromeMock();
const { buildCategoryPrompt, parseItemsFromText, selectTargetFields } =
  await import("./index");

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
});
