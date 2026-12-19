/**
 * Pure DOM reads for fields that already hold a value.
 *
 * Kept separate from the content script so it can be exercised directly. These
 * must stay free of any dependency on the surrounding scanning code: the
 * service worker never sees the DOM, so this is the only place that can decide
 * what a filled field looks like.
 */

export const MAX_CAPTURED_VALUE_LENGTH = 400;

const CREDENTIAL_AUTOCOMPLETE =
  /(^|\s)(current-password|new-password|one-time-code|cc-\S+)(\s|$)/;

/**
 * Credential and payment inputs are never scanned, prompted, learned or
 * filled. `type=password` is the obvious case; `autocomplete` catches OTP,
 * current/new password and card fields that may be plain text inputs.
 */
export function isCredentialField(el: Element) {
  // Tag/type checks instead of `instanceof`: elements inside a same-origin
  // iframe belong to that frame's realm, not this one.
  if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "password") {
    return true;
  }

  const autocomplete = el.getAttribute("autocomplete")?.toLowerCase() ?? "";
  return CREDENTIAL_AUTOCOMPLETE.test(autocomplete);
}

function normalizeCapturedValue(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Reads what is already in a field so the background can tell empty fields from
 * filled ones. Kept short on purpose: this value is sent to Gemini in "fill
 * everything" mode and should never carry a whole page of text.
 */
export function readCurrentValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
) {
  if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "checkbox") {
    return (el as HTMLInputElement).checked ? "true" : "";
  }

  // Never mirror credentials back into prompts or storage.
  if (isCredentialField(el)) {
    return "";
  }

  if (el.tagName === "SELECT") {
    const selected = (el as HTMLSelectElement).selectedOptions[0];
    return normalizeCapturedValue(selected?.textContent ?? "").slice(
      0,
      MAX_CAPTURED_VALUE_LENGTH,
    );
  }

  return normalizeCapturedValue(el.value ?? "").slice(
    0,
    MAX_CAPTURED_VALUE_LENGTH,
  );
}

export function readRadioGroupValue(
  radios: HTMLInputElement[],
  getLabel: (radio: HTMLInputElement) => string,
) {
  const checked = radios.find((radio) => radio.checked);
  if (!checked) return "";

  const label = getLabel(checked).trim();
  return normalizeCapturedValue(label || checked.value).slice(
    0,
    MAX_CAPTURED_VALUE_LENGTH,
  );
}