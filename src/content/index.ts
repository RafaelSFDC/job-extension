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
  // Common selectors for job descriptions on LinkedIn, Greenhouse, Lever, etc.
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
      return el.textContent.trim().substring(0, 15000); // Limit to 15k chars
    }
  }

  // Fallback: get the largest text block
  const bodyText = document.body.innerText;
  return bodyText.substring(0, 10000);
}

function scanFields() {
  const inputElements = Array.from(
    document.querySelectorAll("input, textarea, select"),
  ) as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[];

  return inputElements
    .filter((el) => {
      // Filter out hidden or non-interactive fields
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

      // 1. Check for associated label element
      if (el.id) {
        const labelEl = document.querySelector(`label[for="${el.id}"]`);
        label = labelEl ? labelEl.textContent?.trim() || "" : "";
      }

      // 2. Check for parent label
      if (!label) {
        const parentLabel = el.closest("label");
        label = parentLabel ? parentLabel.textContent?.trim() || "" : "";
      }

      // 3. Check for aria-label or placeholder
      if (!label) {
        label =
          el.getAttribute("aria-label") ||
          ("placeholder" in el ? (el as HTMLInputElement).placeholder : "") ||
          el.name ||
          "";
      }

      // 4. Check for surrounding text (common in custom forms)
      if (!label && el.parentElement) {
        label = el.parentElement.innerText.split("\n")[0].trim();
      }

      return {
        id: el.id || el.name || Math.random().toString(36).substr(2, 9),
        tagName: el.tagName,
        type: el.type,
        name: el.name,
        placeholder:
          "placeholder" in el ? (el as HTMLInputElement).placeholder : "",
        label: label,
      };
    });
}

function setFieldValue(fieldId: string, value: string) {
  const el: any =
    document.getElementById(fieldId) ||
    document.querySelector(`[name="${fieldId}"]`);
  if (!el) return false;

  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));

  return true;
}
