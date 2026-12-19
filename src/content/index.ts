import { readCurrentValue, readRadioGroupValue } from "../lib/field-capture";

const DEV_PORT = 5173;
const WIDGET_STORAGE_KEY = "floatingWidgetState";
const WIDGET_DATASET_KEY = "jobExtensionFieldId";
const WIDGET_HOST_ID = "job-extension-widget-host";
const WIDGET_BUBBLE_SIZE = 56;
const WIDGET_PANEL_WIDTH = 420;
const WIDGET_PANEL_HEIGHT = 680;
const WIDGET_MARGIN = 16;
const WIDGET_GAP = 12;
const LEARN_IDLE_MS = 8_000;

type LearnableAnswer = {
  label: string;
  value: string;
  riskLevel: "low" | "medium" | "high";
};

type WidgetState = {
  isOpen: boolean;
  x: number;
  y: number;
};

type FieldOption = {
  value: string;
  text: string;
};

type FieldDescriptor = {
  id: string;
  tagName: string;
  type: string;
  name: string;
  placeholder: string;
  label: string;
  required: boolean;
  options?: FieldOption[];
  context: string;
  group: string;
  componentKind: string;
  riskLevel: "low" | "medium" | "high";
  currentValue: string;
};

type IncomingMessage = {
  action?: string;
  payload?: {
    fieldId?: string;
    value?: string;
  };
};

const WIDGET_IFRAME_URL =
  import.meta.env.DEV
    ? `http://localhost:${DEV_PORT}/index.html?embedded=1`
    : chrome.runtime.getURL("index.html?embedded=1");

let widgetState: WidgetState | null = null;
let widgetReady = false;
let frameRequested = false;
let bubbleButton: HTMLButtonElement | null = null;
let badgeCount: HTMLSpanElement | null = null;
let widgetPanel: HTMLDivElement | null = null;
let widgetFrame: HTMLIFrameElement | null = null;
let highlightedElement: HTMLElement | null = null;
let highlightTimer: number | undefined;

chrome.runtime.onMessage.addListener(
  (
    request: IncomingMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ) => {
    if (request.action === "SCAN_FOR_FIELDS") {
      const fields = scanFields();
      const jobDescription = extractJobDescription();
      updateBadge(fields.length);
      sendResponse({
        fields,
        jobDescription,
        pageTitle: document.title,
        siteUrl: window.location.href,
        ats: detectATSProvider(),
      });
      return true;
    }

    if (request.action === "SET_FIELD_VALUE" && request.payload?.fieldId) {
      const success = setFieldValue(request.payload.fieldId, request.payload.value ?? "");
      sendResponse({ success });
      return true;
    }

    if (request.action === "HIGHLIGHT_FIELD" && request.payload?.fieldId) {
      sendResponse({ success: highlightField(request.payload.fieldId) });
      return false;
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

/**
 * Learns from what the candidate actually left on the page.
 *
 * Runs on submission and on a long idle window, because the moment a value
 * becomes trustworthy is when the user stopped editing it. This is the only
 * place that can report values the extension did not write, which is what makes
 * it worth learning from rather than a copy of what we just applied.
 */
function collectLearnableAnswers(): LearnableAnswer[] {
  const seenRadioGroups = new Set<string>();
  const answers: LearnableAnswer[] = [];

  for (const descriptor of scanFields()) {
    const value = descriptor.currentValue.trim();
    const label = descriptor.label || descriptor.placeholder || descriptor.name;
    if (!value || !label) continue;
    if (descriptor.type === "password") continue;

    if (descriptor.type === "radio") {
      if (seenRadioGroups.has(descriptor.id)) continue;
      seenRadioGroups.add(descriptor.id);
    }

    answers.push({
      label,
      value,
      riskLevel: descriptor.riskLevel,
    });
  }

  return answers;
}

function reportLearnedAnswers() {
  const answers = collectLearnableAnswers();
  if (!answers.length) return;

  try {
    chrome.runtime.sendMessage(
      {
        action: "REMEMBER_ANSWERS",
        payload: {
          siteUrl: window.location.href,
          ats: detectATSProvider(),
          answers,
        },
      },
      () => {
        // The background may be asleep; a dropped report is retried on the
        // next submit or idle window, so failure here is not worth surfacing.
        void chrome.runtime.lastError;
      },
    );
  } catch {
    // Extension context invalidated during reload.
  }
}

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

document.addEventListener(
  "submit",
  () => {
    // Let the page's own handlers settle so we read post-submit values.
    window.setTimeout(reportLearnedAnswers, 0);
  },
  true,
);

let learnIdleTimer: number | undefined;
document.addEventListener(
  "input",
  () => {
    if (learnIdleTimer) window.clearTimeout(learnIdleTimer);
    learnIdleTimer = window.setTimeout(reportLearnedAnswers, LEARN_IDLE_MS);
  },
  true,
);

window.addEventListener("resize", () => {
  if (!widgetReady || !widgetState) return;

  const clamped = clampWidgetPosition(widgetState.x, widgetState.y);
  widgetState = { ...widgetState, ...clamped };
  applyWidgetPosition();
  void saveWidgetState();
});

window.addEventListener("keydown", (event: KeyboardEvent) => {
  if (event.key !== "Escape" || !widgetState?.isOpen) return;
  if (isEventInsidePanel(event)) return;

  event.preventDefault();
  setWidgetOpen(false);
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

function isEventInsidePanel(event: Event) {
  if (!widgetPanel) return false;
  return event.composedPath().includes(widgetPanel);
}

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

    .bubble.snapping {
      transition: left 200ms ease, top 200ms ease;
    }

    .bubble:active {
      cursor: grabbing;
    }

    .badge {
      position: absolute;
      top: -4px;
      right: -4px;
      min-width: 20px;
      height: 20px;
      padding: 0 5px;
      border-radius: 999px;
      background: #2563eb;
      border: 2px solid #fff;
      color: #fff;
      font-size: 11px;
      line-height: 16px;
      font-weight: 700;
      text-align: center;
      display: none;
    }

    .badge.visible {
      display: block;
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
  bubbleButton.setAttribute("aria-label", "Toggle AI Job Autofill panel");
  bubbleButton.setAttribute("aria-expanded", "false");
  bubbleButton.textContent = "AI";

  badgeCount = document.createElement("span");
  badgeCount.className = "badge";
  badgeCount.setAttribute("aria-hidden", "true");
  bubbleButton.appendChild(badgeCount);

  widgetPanel = document.createElement("div");
  widgetPanel.className = "panel";
  widgetPanel.setAttribute("role", "dialog");
  widgetPanel.setAttribute("aria-label", "AI Job Autofill");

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

function ensureFrame() {
  if (!widgetPanel || frameRequested) return;

  frameRequested = true;
  widgetFrame = document.createElement("iframe");
  widgetFrame.className = "frame";
  widgetFrame.src = WIDGET_IFRAME_URL;
  widgetFrame.title = "AI Job Autofill";
  widgetPanel.appendChild(widgetFrame);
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

    bubbleButton?.classList.remove("snapping");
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
      snapBubbleToNearestEdge();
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
      snapBubbleToNearestEdge();
      await saveWidgetState();
    }
  });

  bubbleButton.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;

    event.preventDefault();
    setWidgetOpen(!(widgetState?.isOpen ?? false));
  });
}

function snapBubbleToNearestEdge() {
  if (!widgetState) return;

  const maxX = window.innerWidth - WIDGET_BUBBLE_SIZE - WIDGET_MARGIN;
  const snappedX = widgetState.x < maxX / 2 ? WIDGET_MARGIN : maxX;
  const clamped = clampWidgetPosition(snappedX, widgetState.y);

  widgetState = { ...widgetState, ...clamped };
  bubbleButton?.classList.add("snapping");
  applyWidgetPosition();
  window.setTimeout(() => {
    bubbleButton?.classList.remove("snapping");
  }, 240);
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

  bubbleButton.style.left = `${widgetState.x}px`;
  bubbleButton.style.top = `${widgetState.y}px`;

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

  const originX = widgetState.x > viewportWidth / 2 ? "right" : "left";
  const originY = widgetState.y > viewportHeight / 2 ? "bottom" : "top";
  widgetPanel.style.transformOrigin = `${originX} ${originY}`;

  widgetPanel.style.left = `${alignedLeft}px`;
  widgetPanel.style.top = `${alignedTop}px`;
}

function setWidgetOpen(nextOpen: boolean, persist = true) {
  if (!widgetState || !widgetPanel) return;

  widgetState = { ...widgetState, isOpen: nextOpen };
  widgetPanel.classList.toggle("open", nextOpen);
  bubbleButton?.setAttribute("aria-expanded", String(nextOpen));

  if (nextOpen) {
    ensureFrame();
  }

  if (persist) {
    void saveWidgetState();
  }
}

function updateBadge(count: number) {
  if (!badgeCount) return;

  badgeCount.textContent = count > 99 ? "99+" : String(count);
  badgeCount.classList.toggle("visible", count > 0);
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

function isVisibleFormField(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
) {
  const style = window.getComputedStyle(el);

  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    !el.disabled &&
    !el.hasAttribute("readonly") &&
    el.type !== "hidden" &&
    el.type !== "submit" &&
    el.type !== "button" &&
    el.type !== "image" &&
    el.type !== "file" &&
    !el.closest('[aria-hidden="true"]') &&
    !el.closest(`#${WIDGET_HOST_ID}`)
  );
}

function scanFields(): FieldDescriptor[] {
  const inputElements = Array.from(
    document.querySelectorAll("input, textarea, select"),
  ) as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[];

  const seenRadioGroups = new Set<string>();

  return inputElements
    .filter(isVisibleFormField)
    .flatMap((el) => {
      if (el instanceof HTMLInputElement && el.type === "radio") {
        if (!el.name || seenRadioGroups.has(el.name)) return [];
        seenRadioGroups.add(el.name);
        return [describeRadioGroup(el)];
      }

      return [describeField(el)];
    });
}

function describeField(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
): FieldDescriptor {
  const label = resolveFieldLabel(el);
  const context = collectFieldContext(el);
  const group = collectFieldGroup(el, label);
  const fieldId =
    el.id ||
    el.name ||
    el.dataset[WIDGET_DATASET_KEY] ||
    `field-${crypto.randomUUID()}`;

  if (!el.id && !el.name) {
    el.dataset[WIDGET_DATASET_KEY] = fieldId;
  }

  return {
    id: fieldId,
    tagName: el.tagName,
    type: el.type,
    name: el.name,
    placeholder: "placeholder" in el ? (el as HTMLInputElement).placeholder : "",
    label,
    required: el.required || el.getAttribute("aria-required") === "true",
    options:
      el instanceof HTMLSelectElement
        ? Array.from(el.options)
            .map((option) => ({
              value: option.value,
              text: option.textContent?.trim() || "",
            }))
            .filter((option) => option.value || option.text)
        : undefined,
    context,
    group,
    componentKind: detectComponentKind(el),
    riskLevel: inferRiskLevel(label, context, el.type),
    currentValue: readCurrentValue(el),
  };
}

function describeRadioGroup(firstRadio: HTMLInputElement): FieldDescriptor {
  const radios = Array.from(
    document.querySelectorAll(
      `input[type="radio"][name="${cssEscape(firstRadio.name)}"]`,
    ),
  ) as HTMLInputElement[];

  const options = radios.map((radio) => ({
    value: radio.value,
    text: getControlLabel(radio) || radio.value,
  }));

  const label =
    firstRadio.closest("fieldset")?.querySelector("legend")?.textContent?.trim() ||
    firstRadio.getAttribute("aria-label") ||
    labelledTextFor(firstRadio) ||
    containerHeuristicLabel(firstRadio);

  const fieldId = firstRadio.name;
  const context = collectFieldContext(firstRadio);
  const group = collectFieldGroup(firstRadio, label);

  return {
    id: fieldId,
    tagName: "INPUT",
    type: "radio",
    name: firstRadio.name,
    placeholder: "",
    label,
    required: radios.some(
      (radio) =>
        radio.required || radio.getAttribute("aria-required") === "true",
    ),
    options,
    context,
    group,
    componentKind: "radio-group",
    riskLevel: inferRiskLevel(label, context, "radio"),
    currentValue: readRadioGroupValue(radios, getControlLabel),
  };
}

function cssEscape(value: string) {
  if (typeof CSS !== "undefined" && CSS.escape) return CSS.escape(value);
  return value.replace(/["\\]/g, "\\$&");
}

function labelledTextFor(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
) {
  if (!el.id) return "";

  const labelEl = document.querySelector(`label[for="${cssEscape(el.id)}"]`);
  return labelEl?.textContent?.trim() || "";
}

function containerHeuristicLabel(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
) {
  if (!el.parentElement) return "";

  const container = el.closest("div, section, li");
  if (!container) return "";

  return ((container as HTMLElement).innerText || "").split("\n")[0].trim();
}

function getControlLabel(el: HTMLInputElement) {
  return (
    el.getAttribute("aria-label") ||
    labelledTextFor(el) ||
    el.closest("label")?.textContent?.trim() ||
    ""
  );
}

function resolveFieldLabel(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
) {
  // 1. Associated label
  let label = labelledTextFor(el);

  // 2. Parent label
  if (!label) {
    label = el.closest("label")?.textContent?.trim() || "";
  }

  // 3. Aria-labelledby
  if (!label && el.getAttribute("aria-labelledby")) {
    const labeledBy = el.getAttribute("aria-labelledby");
    if (labeledBy) {
      label = labelledByIds(labeledBy);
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
  if (!label) {
    label = containerHeuristicLabel(el);
  }

  return label;
}

function labelledByIds(ids: string) {
  return ids
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent?.trim() || "")
    .filter(Boolean)
    .join(" ");
}

/**
 * Sets the value of a field, attempting to bypass React/Vue/Angular state traps
 * by using the native prototype setters and firing appropriate events.
 */
function setFieldValue(fieldId: string, value: string) {
  const el = resolveFieldElement(fieldId);
  if (!el) return false;

  if (el instanceof HTMLInputElement && el.type === "radio") {
    return applyRadioValue(el, value);
  }

  if (el.type === "checkbox") {
    const shouldBeChecked = ["true", "yes", "sim", "1"].includes(value.toLowerCase());
    if (!(el instanceof HTMLInputElement)) return false;

    if (el.checked !== shouldBeChecked) {
      el.click(); // Better for triggering framework listeners
      el.checked = shouldBeChecked;
    }
  } else {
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

function applyRadioValue(anyRadioInGroup: HTMLInputElement, value: string) {
  const radios = Array.from(
    document.querySelectorAll(
      `input[type="radio"][name="${cssEscape(anyRadioInGroup.name)}"]`,
    ),
  ) as HTMLInputElement[];

  if (!radios.length) return false;

  const desired = value.trim().toLowerCase();
  let target = radios.find(
    (radio) => (radio.value || "").trim().toLowerCase() === desired,
  );

  if (!target) {
    target = radios.find(
      (radio) => getControlLabel(radio).trim().toLowerCase() === desired,
    );
  }

  if (!target) {
    const truthyMarkers = ["true", "yes", "sim", "y", "1"];
    const falsyMarkers = ["false", "no", "nao", "não", "0"];
    const wantedPolarity = truthyMarkers.includes(desired)
      ? "truthy"
      : falsyMarkers.includes(desired)
        ? "falsy"
        : null;

    if (wantedPolarity) {
      target = radios.find((radio) => {
        const tokens = `${(radio.value || "").trim().toLowerCase()} ${getControlLabel(radio).trim().toLowerCase()}`
          .split(/[\s|]+/)
          .filter(Boolean);
        return wantedPolarity === "truthy"
          ? truthyMarkers.some((marker) => tokens.includes(marker))
          : falsyMarkers.some((marker) => tokens.includes(marker));
      });
    }
  }

  if (!target) return false;

  if (!target.checked) {
    target.click();
  }
  target.checked = true;
  target.dispatchEvent(new Event("input", { bubbles: true }));
  target.dispatchEvent(new Event("change", { bubbles: true }));

  return true;
}

function resolveFieldElement(
  fieldId: string,
): HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null {
  return (
    (document.getElementById(fieldId) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | null) ||
    (document.querySelector(`[name="${cssEscape(fieldId)}"]`) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | null) ||
    (document.querySelector(
      `[data-${camelToKebabCase(WIDGET_DATASET_KEY)}="${fieldId}"]`,
    ) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null)
  );
}

function highlightField(fieldId: string) {
  const el = resolveFieldElement(fieldId);
  if (!(el instanceof HTMLElement)) return false;

  clearHighlight();

  highlightedElement = el;
  const previousOutline = el.style.outline;
  const previousOutlineOffset = el.style.outlineOffset;

  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.style.outline = "2px solid #2563eb";
  el.style.outlineOffset = "2px";

  highlightTimer = window.setTimeout(() => {
    clearHighlight(previousOutline, previousOutlineOffset);
  }, 1800);

  return true;
}

function clearHighlight(previousOutline?: string, previousOutlineOffset?: string) {
  window.clearTimeout(highlightTimer);

  if (highlightedElement) {
    highlightedElement.style.outline = previousOutline ?? "";
    highlightedElement.style.outlineOffset = previousOutlineOffset ?? "";
    highlightedElement = null;
  }
}

function camelToKebabCase(value: string) {
  return value.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function collectFieldContext(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
) {
  const contextCandidates = [
    describedByText(el),
    el.closest("fieldset")?.textContent,
    el.closest("form")?.querySelector("h1, h2, h3")?.textContent,
    el.parentElement?.textContent,
  ]
    .map((value) => (value ? value.replace(/\s+/g, " ").trim() : ""))
    .filter(Boolean);

  return Array.from(new Set(contextCandidates)).join(" | ").slice(0, 500);
}

function describedByText(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
) {
  const describedBy = el.getAttribute("aria-describedby");
  if (!describedBy) return "";

  return labelledByIds(describedBy);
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

  const has = (selector: string) => {
    try {
      return Boolean(document.querySelector(selector));
    } catch {
      return false;
    }
  };

  if (host.includes("myworkdayjobs") || host.includes("workday")) {
    return "workday";
  }
  if (host.includes("greenhouse") || has("iframe[src*='boards.greenhouse.io'], #application")) {
    return "greenhouse";
  }
  if (host.includes("lever.co") || has("#apply-form, .lever-job-posting, .posting")) {
    return "lever";
  }
  if (host.includes("ashby") || has("iframe[src*='ashbyhq.com'], [class*='ashby']")) {
    return "ashby";
  }
  if (has("[data-automation-id]")) {
    return "workday";
  }

  return "generic";
}
