chrome.runtime.onMessage.addListener(
  (
    request: any,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: any) => void,
  ) => {
    if (request.action === "SCAN_FOR_FIELDS") {
      const fields = scanFields();
      sendResponse({ fields });
    } else if (request.action === "SET_FIELD_VALUE") {
      const success = setFieldValue(
        request.payload.fieldId,
        request.payload.value,
      );
      sendResponse({ success });
    }
  },
);

function scanFields() {
  const inputElements = Array.from(
    document.querySelectorAll("input, textarea, select"),
  );
  return inputElements.map((el: any) => {
    // Basic heuristic for label
    let label = "";
    if (el.id) {
      const labelEl = document.querySelector(`label[for="${el.id}"]`);
      label = labelEl ? labelEl.textContent?.trim() || "" : "";
    }
    if (!label) {
      label = el.getAttribute("aria-label") || el.placeholder || el.name || "";
    }

    return {
      id:
        el.id ||
        el.getAttribute("name") ||
        Math.random().toString(36).substr(2, 9),
      tagName: el.tagName,
      type: el.type,
      name: el.name,
      placeholder: el.placeholder,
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
