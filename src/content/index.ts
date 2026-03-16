const WIDGET_STORAGE_KEY = "floatingWidgetState";
const WIDGET_DATASET_KEY = "jobExtensionFieldId";
const WIDGET_HOST_ID = "job-extension-widget-host";
const WIDGET_BUBBLE_SIZE = 56;
const WIDGET_PANEL_WIDTH = 420;
const WIDGET_PANEL_HEIGHT = 680;
const WIDGET_MARGIN = 16;
const WIDGET_GAP = 12;
const WIDGET_IFRAME_URL = chrome.runtime.getURL("index.html?embedded=1");

type WidgetState = {
  isOpen: boolean;
  x: number;
  y: number;
};

type FieldDescriptor = {
  id: string;
  tagName: string;
  type: string;
  name: string;
  placeholder: string;
  label: string;
  required: boolean;
  options?: Array<{
    value: string;
    text: string;
  }>;
  context: string;
  group: string;
  componentKind: string;
  riskLevel: "low" | "medium" | "high";
};

let widgetState: WidgetState | null = null;
let widgetReady = false;
let bubbleButton: HTMLButtonElement | null = null;
let widgetPanel: HTMLDivElement | null = null;
let widgetFrame: HTMLIFrameElement | null = null;

chrome.runtime.onMessage.addListener(
  (
    request: { action?: string; payload?: { fieldId: string; value: string } },
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ) => {
    if (request.action === "SCAN_FOR_FIELDS") {
      const fields = scanFields();
      const jobDescription = extractJobDescription();
      sendResponse({
        fields,
        jobDescription,
        pageTitle: document.title,
        siteUrl: window.location.href,
        ats: detectATSProvider(),
      });
      return true;
    }

    if (request.action === "SET_FIELD_VALUE" && request.payload) {
      const success = setFieldValue(
        request.payload.fieldId,
        request.payload.value,
      );
      sendResponse({ success });
      return true;
    }

    if (request.action === "TOGGLE_OVERLAY_WIDGET") {
      ensureWidget()
        .then(() => {
          if (widgetState) {
            setWidgetOpen(!widgetState.isOpen);
          }
          sendResponse({ success: true });
        })
        .catch((error: Error) => {
          sendResponse({ success: false, error: error.message });
        });
      return true;
    }

    return false;
  },
);

if (document.body) {
  void ensureWidget();
} else {
  window.addEventListener(
    "DOMContentLoaded",
    () => {
      void ensureWidget();
    },
    { once: true },
  );
}

window.addEventListener("resize", () => {
  if (!widgetReady || !widgetState) return;

  const clamped = clampWidgetPosition(widgetState.x, widgetState.y);
  widgetState = { ...widgetState, ...clamped };
  applyWidgetPosition();
  void saveWidgetState();
});

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== widgetFrame?.contentWindow) return;

  if (
    event.data &&
    typeof event.data === "object" &&
    event.data.source === "job-extension-ui" &&
    event.data.type === "MINIMIZE_WIDGET"
  ) {
    setWidgetOpen(false);
  }
});

async function ensureWidget() {
  if (widgetReady) return;
  if (!document.body) throw new Error("Document body is not available");

  widgetState = await loadWidgetState();

  const host = document.createElement("div");
  host.id = WIDGET_HOST_ID;

  const shadowRoot = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    :host {
      all: initial;
    }

    .viewport {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483647;
      font-family: Inter, system-ui, sans-serif;
    }

    .bubble {
      position: fixed;
      width: ${WIDGET_BUBBLE_SIZE}px;
      height: ${WIDGET_BUBBLE_SIZE}px;
      border: none;
      border-radius: 999px;
      background: linear-gradient(135deg, #111827 0%, #2563eb 100%);
      color: #fff;
      box-shadow: 0 18px 45px rgba(15, 23, 42, 0.32);
      cursor: grab;
      pointer-events: auto;
      display: grid;
      place-items: center;
      font-size: 14px;
      font-weight: 700;
      letter-spacing: 0.04em;
      user-select: none;
      touch-action: none;
    }

    .bubble:active {
      cursor: grabbing;
    }

    .panel {
      position: fixed;
      width: ${WIDGET_PANEL_WIDTH}px;
      height: ${WIDGET_PANEL_HEIGHT}px;
      border-radius: 24px;
      overflow: hidden;
      background: rgba(255, 255, 255, 0.96);
      box-shadow: 0 24px 70px rgba(15, 23, 42, 0.28);
      border: 1px solid rgba(148, 163, 184, 0.22);
      pointer-events: auto;
      opacity: 0;
      transform: scale(0.96);
      transform-origin: bottom right;
      transition:
        opacity 180ms ease,
        transform 180ms ease;
      visibility: hidden;
      backdrop-filter: blur(16px);
    }

    .panel.open {
      opacity: 1;
      transform: scale(1);
      visibility: visible;
    }

    .frame {
      width: 100%;
      height: 100%;
      border: none;
      background: transparent;
    }

    @media (max-width: 640px) {
      .panel {
        width: min(calc(100vw - ${WIDGET_MARGIN * 2}px), ${WIDGET_PANEL_WIDTH}px);
        height: min(calc(100vh - ${WIDGET_MARGIN * 2}px), ${WIDGET_PANEL_HEIGHT}px);
      }
    }
  `;

  const viewport = document.createElement("div");
  viewport.className = "viewport";

  bubbleButton = document.createElement("button");
  bubbleButton.type = "button";
  bubbleButton.className = "bubble";
  bubbleButton.title = "Open AI Job Autofill";
  bubbleButton.setAttribute("aria-label", "Open AI Job Autofill");
  bubbleButton.textContent = "AI";

  widgetPanel = document.createElement("div");
  widgetPanel.className = "panel";

  widgetFrame = document.createElement("iframe");
  widgetFrame.className = "frame";
  widgetFrame.src = WIDGET_IFRAME_URL;
  widgetFrame.title = "AI Job Autofill";
  widgetPanel.appendChild(widgetFrame);

  viewport.appendChild(bubbleButton);
  viewport.appendChild(widgetPanel);
  shadowRoot.appendChild(style);
  shadowRoot.appendChild(viewport);
  document.documentElement.appendChild(host);

  bindWidgetEvents();
  applyWidgetPosition();
  setWidgetOpen(widgetState.isOpen, false);

  widgetReady = true;
}

function bindWidgetEvents() {
  if (!bubbleButton) return;

  let startX = 0;
  let startY = 0;
  let originX = 0;
  let originY = 0;
  let pointerId: number | null = null;
  let dragged = false;

  bubbleButton.addEventListener("pointerdown", (event: PointerEvent) => {
    if (!widgetState) return;

    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    originX = widgetState.x;
    originY = widgetState.y;
    dragged = false;

    bubbleButton?.setPointerCapture(pointerId);
    event.preventDefault();
  });

  bubbleButton.addEventListener("pointermove", (event: PointerEvent) => {
    if (!widgetState || pointerId !== event.pointerId) return;

    const deltaX = event.clientX - startX;
    const deltaY = event.clientY - startY;

    if (!dragged && Math.hypot(deltaX, deltaY) > 4) {
      dragged = true;
    }

    if (!dragged) return;

    const nextPosition = clampWidgetPosition(originX + deltaX, originY + deltaY);
    widgetState = { ...widgetState, ...nextPosition };
    applyWidgetPosition();
  });

  bubbleButton.addEventListener("pointerup", async (event: PointerEvent) => {
    if (pointerId !== event.pointerId) return;

    bubbleButton?.releasePointerCapture(event.pointerId);
    pointerId = null;

    if (dragged) {
      await saveWidgetState();
      return;
    }

    setWidgetOpen(!(widgetState?.isOpen ?? false));
  });

  bubbleButton.addEventListener("pointercancel", async (event: PointerEvent) => {
    if (pointerId !== event.pointerId) return;

    bubbleButton?.releasePointerCapture(event.pointerId);
    pointerId = null;

    if (dragged) {
      await saveWidgetState();
    }
  });

  bubbleButton.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;

    event.preventDefault();
    setWidgetOpen(!(widgetState?.isOpen ?? false));
  });
}

function clampWidgetPosition(x: number, y: number) {
  const maxX = Math.max(WIDGET_MARGIN, window.innerWidth - WIDGET_BUBBLE_SIZE - WIDGET_MARGIN);
  const maxY = Math.max(WIDGET_MARGIN, window.innerHeight - WIDGET_BUBBLE_SIZE - WIDGET_MARGIN);

  return {
    x: Math.min(Math.max(WIDGET_MARGIN, x), maxX),
    y: Math.min(Math.max(WIDGET_MARGIN, y), maxY),
  };
}

function applyWidgetPosition() {
  if (!widgetState || !bubbleButton || !widgetPanel) return;

  const bubbleLeft = `${widgetState.x}px`;
  const bubbleTop = `${widgetState.y}px`;

  bubbleButton.style.left = bubbleLeft;
  bubbleButton.style.top = bubbleTop;

  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const panelWidth = Math.min(WIDGET_PANEL_WIDTH, viewportWidth - WIDGET_MARGIN * 2);
  const panelHeight = Math.min(WIDGET_PANEL_HEIGHT, viewportHeight - WIDGET_MARGIN * 2);
  const preferredLeft = widgetState.x + WIDGET_BUBBLE_SIZE - panelWidth;
  const alignedLeft = Math.min(
    Math.max(WIDGET_MARGIN, preferredLeft),
    Math.max(WIDGET_MARGIN, viewportWidth - panelWidth - WIDGET_MARGIN),
  );

  const topAbove = widgetState.y - panelHeight - WIDGET_GAP;
  const topBelow = widgetState.y + WIDGET_BUBBLE_SIZE + WIDGET_GAP;
  const alignedTop =
    topAbove >= WIDGET_MARGIN
      ? topAbove
      : Math.min(
          topBelow,
          Math.max(WIDGET_MARGIN, viewportHeight - panelHeight - WIDGET_MARGIN),
        );

  widgetPanel.style.left = `${alignedLeft}px`;
  widgetPanel.style.top = `${alignedTop}px`;
}

function setWidgetOpen(nextOpen: boolean, persist = true) {
  if (!widgetState || !widgetPanel) return;

  widgetState = { ...widgetState, isOpen: nextOpen };
  widgetPanel.classList.toggle("open", nextOpen);

  if (persist) {
    void saveWidgetState();
  }
}

function loadWidgetState(): Promise<WidgetState> {
  return new Promise((resolve) => {
    chrome.storage.local.get([WIDGET_STORAGE_KEY], (result) => {
      const storedState = result[WIDGET_STORAGE_KEY] as Partial<WidgetState> | undefined;
      const defaults = {
        x: window.innerWidth - WIDGET_BUBBLE_SIZE - 24,
        y: window.innerHeight - WIDGET_BUBBLE_SIZE - 24,
        isOpen: false,
      };

      const resolved = {
        ...defaults,
        ...(storedState ?? {}),
      };

      resolve({
        ...resolved,
        ...clampWidgetPosition(resolved.x, resolved.y),
      });
    });
  });
}

function saveWidgetState(): Promise<void> {
  if (!widgetState) return Promise.resolve();

  return new Promise((resolve) => {
    chrome.storage.local.set({ [WIDGET_STORAGE_KEY]: widgetState }, () => {
      resolve();
    });
  });
}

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

function scanFields(): FieldDescriptor[] {
  const inputElements = Array.from(
    document.querySelectorAll("input, textarea, select"),
  ) as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[];

  return inputElements
    .filter((el) => {
      const style = window.getComputedStyle(el);
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        !el.disabled &&
        !el.hasAttribute("readonly") &&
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
          label = labeledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent?.trim() || "")
            .filter(Boolean)
            .join(" ");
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

      const fieldId =
        el.id ||
        el.name ||
        el.dataset[WIDGET_DATASET_KEY] ||
        `field-${crypto.randomUUID()}`;

      const options =
        el instanceof HTMLSelectElement
          ? Array.from(el.options)
              .map((option) => ({
                value: option.value,
                text: option.textContent?.trim() || "",
              }))
              .filter((option) => option.value || option.text)
          : undefined;

      const context = collectFieldContext(el);
      const group = collectFieldGroup(el, label);
      const componentKind = detectComponentKind(el);
      const riskLevel = inferRiskLevel(label, context, el.type);

      if (!el.id && !el.name) {
        el.dataset[WIDGET_DATASET_KEY] = fieldId;
      }

      return {
        id: fieldId,
        tagName: el.tagName,
        type: el.type,
        name: el.name,
        placeholder:
          "placeholder" in el ? (el as HTMLInputElement).placeholder : "",
        label,
        required: el.required || el.getAttribute("aria-required") === "true",
        options,
        context,
        group,
        componentKind,
        riskLevel,
      };
    });
}

/**
 * Sets the value of a field, attempting to bypass React/Vue/Angular state traps
 * by using the native prototype setters and firing appropriate events.
 */
function setFieldValue(fieldId: string, value: string) {
  const el =
    (document.getElementById(fieldId) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | null) ||
    (document.querySelector(`[name="${fieldId}"]`) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | null) ||
    (document.querySelector(
      `[data-${camelToKebabCase(WIDGET_DATASET_KEY)}="${fieldId}"]`,
    ) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null);

  if (!el) return false;

  // Handle Checkboxes/Radios
  if (el.type === "checkbox" || el.type === "radio") {
    if (!(el instanceof HTMLInputElement)) return false;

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

function camelToKebabCase(value: string) {
  return value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function collectFieldContext(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
) {
  const contextCandidates = [
    el.getAttribute("aria-describedby"),
    el.closest("fieldset")?.textContent,
    el.closest("form")?.querySelector("h1, h2, h3")?.textContent,
    el.parentElement?.textContent,
  ]
    .flatMap((value) => {
      if (!value) return [];

      if (value.includes(" ")) {
        return [value];
      }

      const describedBy = document.getElementById(value)?.textContent;
      return describedBy ? [describedBy] : [];
    })
    .map((value) => value.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  return Array.from(new Set(contextCandidates)).join(" | ").slice(0, 500);
}

function collectFieldGroup(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  label: string,
) {
  const group =
    el.closest("fieldset")?.querySelector("legend")?.textContent ||
    el.closest("[data-qa], [data-test-id], section")?.getAttribute("aria-label") ||
    el.closest("section")?.querySelector("h1, h2, h3, h4")?.textContent ||
    label;

  return group?.replace(/\s+/g, " ").trim().slice(0, 120) || "";
}

function detectComponentKind(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
) {
  if (el instanceof HTMLSelectElement) return "native-select";
  if (el instanceof HTMLTextAreaElement) return "textarea";
  if (el.getAttribute("role") === "combobox") return "combobox";
  if (el.type === "checkbox") return "checkbox";
  if (el.type === "radio") return "radio";
  if (el.type === "file") return "file";
  return "text-input";
}

function inferRiskLevel(label: string, context: string, fieldType: string) {
  const combined = `${label} ${context} ${fieldType}`.toLowerCase();

  if (
    /salary|compensation|sponsorship|authorization|visa|cover letter|motivation|privacy|terms|consent/.test(
      combined,
    )
  ) {
    return "high";
  }

  if (/location|experience|education|start date|notice/.test(combined)) {
    return "medium";
  }

  return "low";
}

function detectATSProvider() {
  const host = window.location.hostname.toLowerCase();
  const bodyHtml = document.body.innerHTML.toLowerCase();

  if (host.includes("greenhouse") || bodyHtml.includes("greenhouse.io")) {
    return "greenhouse";
  }
  if (host.includes("lever.co") || bodyHtml.includes("lever")) {
    return "lever";
  }
  if (host.includes("myworkdayjobs") || bodyHtml.includes("workday")) {
    return "workday";
  }
  if (host.includes("ashby") || bodyHtml.includes("ashbyhq")) {
    return "ashby";
  }

  return "generic";
}
