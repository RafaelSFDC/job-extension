import { describe, expect, it } from "vitest";

import {
  isCredentialField,
  MAX_CAPTURED_VALUE_LENGTH,
  readCurrentValue,
  readRadioGroupValue,
} from "./field-capture";

function makeInput(type: string, value = "", autocomplete?: string) {
  const input = document.createElement("input");
  input.type = type;
  input.value = value;
  if (autocomplete) input.setAttribute("autocomplete", autocomplete);
  return input;
}

describe("isCredentialField", () => {
  it("flags password inputs", () => {
    expect(isCredentialField(makeInput("password"))).toBe(true);
  });

  it("flags credential autocomplete tokens", () => {
    expect(isCredentialField(makeInput("text", "", "one-time-code"))).toBe(true);
    expect(isCredentialField(makeInput("text", "", "current-password"))).toBe(true);
    expect(isCredentialField(makeInput("text", "", "new-password"))).toBe(true);
    expect(isCredentialField(makeInput("text", "", "cc-number"))).toBe(true);
  });

  it("does not flag ordinary text inputs", () => {
    expect(isCredentialField(makeInput("text", "hello"))).toBe(false);
    expect(isCredentialField(makeInput("email", "a@b.com", "email"))).toBe(false);
  });
});

describe("readCurrentValue", () => {
  it("never mirrors a password value", () => {
    expect(readCurrentValue(makeInput("password", "secret"))).toBe("");
  });

  it("never mirrors a credential-autocomplete value", () => {
    expect(readCurrentValue(makeInput("text", "123456", "one-time-code"))).toBe("");
  });

  it("reports checkbox state", () => {
    const checkbox = makeInput("checkbox");
    checkbox.checked = true;
    expect(readCurrentValue(checkbox)).toBe("true");

    checkbox.checked = false;
    expect(readCurrentValue(checkbox)).toBe("");
  });

  it("reads the selected option text of a select", () => {
    const select = document.createElement("select");
    select.innerHTML = '<option value="br">Brazil</option><option value="us">United States</option>';
    select.selectedIndex = 1;
    expect(readCurrentValue(select)).toBe("United States");
  });

  it("normalizes whitespace and truncates long values", () => {
    const input = makeInput("text", `  hello \n  world ${"x".repeat(MAX_CAPTURED_VALUE_LENGTH * 2)}`);
    const captured = readCurrentValue(input);

    expect(captured.startsWith("hello world")).toBe(true);
    expect(captured.length).toBe(MAX_CAPTURED_VALUE_LENGTH);
  });
});

describe("readRadioGroupValue", () => {
  const getLabel = (radio: HTMLInputElement) => radio.getAttribute("aria-label") ?? radio.value;

  it("returns the checked radio label", () => {
    const first = makeInput("radio");
    first.value = "yes";
    first.setAttribute("aria-label", "Yes");

    const second = makeInput("radio");
    second.value = "no";
    second.checked = true;

    expect(readRadioGroupValue([first, second], getLabel)).toBe("no");
  });

  it("returns empty when nothing is checked", () => {
    expect(readRadioGroupValue([makeInput("radio")], getLabel)).toBe("");
  });
});
