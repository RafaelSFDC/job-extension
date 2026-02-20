chrome.runtime.onMessage.addListener(
  (
    request: any,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void,
  ) => {
    if (request.action === "SCAN_FOR_FIELDS") {
      const fields = scanFields();
      const jobDescription = extractJobDescription();
      sendResponse({ fields, jobDescription });
    } else if (request.action === "SET_FIELD_VALUE") {
      const success = setFieldValue(
        request.payload.fieldId,
        request.payload.value,
      );
      sendResponse({ success });
    }
    return true;
  },
);

function extractJobDescription() {
  const selectors = [
    "#job-description",
    ".job-description",
    "[class*='job-description']",
    "[class*='description']",
    "#description",
    "article",
    "main",
  ];

  for (const selector of selectors) {
    const el = document.querySelector(selector);
    if (el && el.textContent && el.textContent.length > 200) {
      return el.textContent.trim().substring(0, 15000);
    }
  }

  // Fallback: clean the body text to reduce tokens
  const clone = document.body.cloneNode(true) as HTMLElement;
  const elementsToRemove = clone.querySelectorAll(
    "script, style, nav, footer, header, aside, svg, img, form, iframe",
  );
  elementsToRemove.forEach((el) => el.remove());

  const textMatches = Array.from(clone.querySelectorAll("h1, h2, h3, p, li"))
    .map((el) => el.textContent?.trim() || "")
    .filter((text) => text.length > 20);

  if (textMatches.length > 0) {
    return textMatches.join("\n\n").substring(0, 15000);
  }

  return document.body.innerText.substring(0, 10000);
}

function scanFields() {
  const inputElements = Array.from(
    document.querySelectorAll("input, textarea, select"),
  ) as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[];

  return inputElements
    .filter((el) => {
      const style = window.getComputedStyle(el);
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        el.type !== "hidden" &&
        el.type !== "submit" &&
        el.type !== "button"
      );
    })
    .map((el) => {
      let label = "";

      // 1. Associated label
      if (el.id) {
        const labelEl = document.querySelector(`label[for="${el.id}"]`);
        if (labelEl) label = labelEl.textContent?.trim() || "";
      }

      // 2. Parent label
      if (!label) {
        const parentLabel = el.closest("label");
        if (parentLabel) label = parentLabel.textContent?.trim() || "";
      }

      // 3. Aria-labelledby
      if (!label && el.getAttribute("aria-labelledby")) {
        const labeledBy = el.getAttribute("aria-labelledby");
        if (labeledBy) {
          const labelEl = document.getElementById(labeledBy);
          if (labelEl) label = labelEl.textContent?.trim() || "";
        }
      }

      // 4. Aria-label / Placeholder / Name
      if (!label) {
        label =
          el.getAttribute("aria-label") ||
          ("placeholder" in el ? (el as HTMLInputElement).placeholder : "") ||
          el.name ||
          "";
      }

      // 5. Container Text (Heuristic)
      if (!label && el.parentElement) {
        const container = el.closest("div, section");
        if (container) {
          label = (container as HTMLElement).innerText.split("\n")[0].trim();
        }
      }

      return {
        id:
          el.id ||
          el.name ||
          `field-${Math.random().toString(36).substr(2, 9)}`,
        tagName: el.tagName,
        type: el.type,
        name: el.name,
        placeholder:
          "placeholder" in el ? (el as HTMLInputElement).placeholder : "",
        label: label,
      };
    });
}

/**
 * Sets the value of a field, attempting to bypass React/Vue/Angular state traps
 * by using the native prototype setters and firing appropriate events.
 */
function setFieldValue(fieldId: string, value: string) {
  const el: any =
    document.getElementById(fieldId) ||
    document.querySelector(`[name="${fieldId}"]`);

  if (!el) return false;

  // Handle Checkboxes/Radios
  if (el.type === "checkbox" || el.type === "radio") {
    const shouldBeChecked =
      value === "true" || value === "yes" || value === "Sim";
    if (el.checked !== shouldBeChecked) {
      el.click(); // Better for triggering framework listeners
      el.checked = shouldBeChecked;
    }
  } else {
    // Handle Text/Select/Textarea
    // Attempt to bypass React/Vue value setters which often block simple el.value = x
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )?.set;
    const nativeTextAreaValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    const nativeSelectValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLSelectElement.prototype,
      "value",
    )?.set;

    let setter = nativeInputValueSetter;
    if (el.tagName === "TEXTAREA") setter = nativeTextAreaValueSetter;
    if (el.tagName === "SELECT") setter = nativeSelectValueSetter;

    if (setter && setter.call) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
  }

  // Dispatch events to notify the page's framework
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));

  return true;
}
