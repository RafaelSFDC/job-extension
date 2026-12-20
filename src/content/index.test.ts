import { afterEach, describe, expect, it, vi } from "vitest";

import { dispatchRuntimeMessage, installChromeMock } from "../test/chrome-mock";

// The content script captures chrome at import time.
const chromeMock = installChromeMock();
const { setFieldValue } = await import("./index");

function mount<T extends HTMLElement>(el: T, fieldId: string): T {
  el.dataset.jobExtensionFieldId = fieldId;
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("setFieldValue", () => {
  it("fills a text input and reports success", () => {
    const input = mount(document.createElement("input"), "text-1");

    expect(setFieldValue("text-1", "Hello")).toBe(true);
    expect(input.value).toBe("Hello");
  });

  it("tolerates a page mask that reformats the value", () => {
    const input = mount(document.createElement("input"), "text-2");
    input.addEventListener("input", () => {
      input.value = input.value.toUpperCase();
    });

    expect(setFieldValue("text-2", "hello")).toBe(true);
    expect(input.value).toBe("HELLO");
  });

  it("reports failure when the page reverts the value", () => {
    const input = mount(document.createElement("input"), "text-3");
    input.addEventListener("input", () => {
      input.value = "";
    });

    expect(setFieldValue("text-3", "hello")).toBe(false);
    expect(input.value).toBe("");
  });

  it("refuses disabled and read-only fields", () => {
    const disabled = mount(document.createElement("input"), "text-4");
    disabled.disabled = true;
    const readOnly = mount(document.createElement("input"), "text-5");
    readOnly.readOnly = true;

    expect(setFieldValue("text-4", "x")).toBe(false);
    expect(setFieldValue("text-5", "x")).toBe(false);
  });

  it("selects an option by text and refuses unmatched values", () => {
    const select = mount(document.createElement("select"), "select-1");
    select.innerHTML =
      '<option value="">Choose</option><option value="br">Brazil</option>';

    expect(setFieldValue("select-1", "brazil")).toBe(true);
    expect(select.value).toBe("br");

    expect(setFieldValue("select-1", "Narnia")).toBe(false);
    expect(select.value).toBe("br");
  });

  it("checks a checkbox for affirmative values", () => {
    const checkbox = mount(document.createElement("input"), "check-1");
    checkbox.type = "checkbox";

    expect(setFieldValue("check-1", "yes")).toBe(true);
    expect(checkbox.checked).toBe(true);

    expect(setFieldValue("check-1", "no")).toBe(true);
    expect(checkbox.checked).toBe(false);
  });

  it("clicks the matching radio in a group", () => {
    vi.spyOn(HTMLInputElement.prototype, "getClientRects").mockReturnValue([
      {},
    ] as unknown as DOMRectList);

    const yes = mount(document.createElement("input"), "radio-1");
    yes.type = "radio";
    yes.value = "yes";
    yes.name = "sponsorship";
    const no = mount(document.createElement("input"), "radio-1");
    no.type = "radio";
    no.value = "no";
    no.name = "sponsorship";

    expect(setFieldValue("radio-1", "yes")).toBe(true);
    expect(yes.checked).toBe(true);
    expect(no.checked).toBe(false);
  });

  it("caps a huge scan and reports truncation", async () => {
    vi.spyOn(HTMLInputElement.prototype, "getClientRects").mockReturnValue([
      {},
    ] as unknown as DOMRectList);

    for (let index = 0; index < 300; index += 1) {
      document.body.appendChild(document.createElement("input"));
    }

    const response = (await dispatchRuntimeMessage(chromeMock.runtimeMessage, {
      action: "SCAN_FOR_FIELDS",
    })) as { fields: unknown[]; truncated: boolean };

    expect(response.fields).toHaveLength(250);
    expect(response.truncated).toBe(true);
  });
});
