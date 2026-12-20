import {
  isCredentialField,
  readCurrentValue,
  readRadioGroupValue,
} from "../lib/field-capture";
import { shouldLearnFromPage } from "../lib/learning";
import { inferRiskLevel } from "../lib/risk";
import {
  MAX_FIELD_LABEL_LENGTH,
  MAX_FIELD_OPTIONS,
  MAX_OPTION_TEXT_LENGTH,
  MAX_SCAN_FIELDS,
} from "../lib/types";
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

// With all_frames the script runs in every frame; only the top frame owns the
// widget and the learning loop.
const isTopFrame = window.top === window;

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
// Learning reads what the user typed, so it waits for an explicit sign that
// this page is an application: a recognized ATS, the widget opened by the
// user, or a resume upload. Deliberately per document lifetime: opening the
// widget once means this tab is being used for an application, and SPA route
// changes cannot be detected reliably.
let widgetEngagedByUser = false;
let widgetInitPromise: Promise<void> | null = null;
let widgetHost: HTMLDivElement | null = null;
let frameRequested = false;
let bubbleButton: HTMLButtonElement | null = null;
let badgeCount: HTMLSpanElement | null = null;
let widgetPanel: HTMLDivElement | null = null;
let widgetFrame: HTMLIFrameElement | null = null;
let highlightedElement: HTMLElement | null = null;
let highlightedOutline = "";
let highlightedOutlineOffset = "";
let highlightTimer: number | undefined;

let fieldTokenCounter = 0;

/**
 * Unique per scan, and safe in insecure contexts: `crypto.randomUUID` only
 * exists on https pages, while `getRandomValues` exists everywhere.
 */
function createFieldToken() {
  const cryptoObj = globalThis.crypto;

  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();

  if (cryptoObj?.getRandomValues) {
    const bytes = cryptoObj.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    );
  }

  fieldTokenCounter += 1;
  return `${Date.now().toString(36)}-${fieldTokenCounter}`;
}

chrome.runtime.onMessage.addListener(
  (
    request: IncomingMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ) => {
    try {
      return handleRuntimeMessage(request, sendResponse);
    } catch (error) {
      // Never leave the sender hanging: always answer, even on a throw.
      sendResponse({
        success: false,
        error: error instanceof Error ? error.message : "Unknown content script error",
      });
      return false;
    }
  },
);

function handleRuntimeMessage(
  request: IncomingMessage,
  sendResponse: (response?: unknown) => void,
): boolean {
  if (request.action === "SCAN_FOR_FIELDS") {
    const fields = scanFields();
    const jobDescription = extractJobDescription();
    updateBadge(fields.length);
    sendResponse({
      fields,
      truncated: scanTruncated,
      // Only the top frame's description is used by the caller.
      jobDescription: isTopFrame ? jobDescription : "",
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

  if (request.action === "PING_FRAME") {
    // The background rebuilds its frame registry by broadcasting this.
    try {
      chrome.runtime.sendMessage({ action: "FRAME_READY" }, () => {
        // The background does not answer this notification.
        void chrome.runtime.lastError;
      });
    } catch {
      // Extension context invalidated.
    }
    return false;
  }

  if (request.action === "TOGGLE_OVERLAY_WIDGET") {
    if (!isTopFrame) return false;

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
}

/**
 * Learns from what the candidate actually left on the page.
 *
 * Runs on submission and on a long idle window, because the moment a value
 * becomes trustworthy is when the user stopped editing it. This is the only
 * place that can report values the extension did not write, which is what makes
 * it worth learning from rather than a copy of what we just applied.
 */
/**
 * Only values that belong to a job application are worth remembering. Search
 * boxes, newsletter inputs and login forms share the page but not the meaning.
 */
// Word-boundary pattern: avoids "capacity" matching "city" or "username"
// matching "name".
const APPLICATION_FIELD_PATTERN =
  /(^|[^a-z0-9])(name|email|phone|mobile|address|city|state|country|zip|postal|linkedin|github|portfolio|website|resume|cv|cover letter|work|company|employer|role|title|education|degree|university|school|experience|notice|availability|relocation|salary|authorization|sponsorship|gender|veteran|disability)([^a-z0-9]|$)/;

function isApplicationRelevantField(descriptor: FieldDescriptor) {
  if (
    descriptor.type === "email" ||
    descriptor.type === "tel" ||
    descriptor.type === "url"
  ) {
    return true;
  }

  const text =
    `${descriptor.label} ${descriptor.placeholder} ${descriptor.name} ${descriptor.group} ${descriptor.context}`.toLowerCase();

  return APPLICATION_FIELD_PATTERN.test(text);
}

/**
 * A resume upload is a strong signal that this page is an application. Plain
 * file inputs (avatar, attachments) are not: require a visible, form-scoped
 * input whose label, name or accept list hints at a resume.
 */
function hasResumeUploadField() {
  const inputs = document.querySelectorAll<HTMLInputElement>("form input[type='file']");

  for (const input of inputs) {
    if (input.getClientRects().length === 0) continue;

    const labels = input.labels ? Array.from(input.labels) : [];
    const hint = [
      input.name,
      input.id,
      input.getAttribute("aria-label") ?? "",
      input.getAttribute("placeholder") ?? "",
      ...labels.map((label) => label.textContent ?? ""),
    ]
      .join(" ")
      .toLowerCase();
    const accept = (input.accept || "").toLowerCase();

    if (/resume|curriculum|\bcv\b/.test(hint) || /\.pdf|\.doc|wordprocessingml/.test(accept)) {
      return true;
    }
  }

  return false;
}

function collectLearnableAnswers(descriptors: FieldDescriptor[]): LearnableAnswer[] {
  const seenRadioGroups = new Set<string>();
  const answers: LearnableAnswer[] = [];

  for (const descriptor of descriptors) {
    const value = descriptor.currentValue.trim();
    const label = descriptor.label || descriptor.placeholder || descriptor.name;
    if (!value || !label) continue;
    if (!isApplicationRelevantField(descriptor)) continue;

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
  // Only the top frame owns the widget and the learning loop.
  if (window.top !== window) return;

  const ats = detectATSProvider();
  const hasFormFields = Boolean(
    document.querySelector("form input, form textarea, form select, input[type='email']"),
  );

  // Cheap gate before the (potentially expensive) full scan.
  if (ats === "generic" && !hasFormFields) return;

  const descriptors = scanFields();
  const answers = collectLearnableAnswers(descriptors);
  if (!answers.length) return;

  // A generic page can share fields with a profile, checkout or newsletter
  // form. Outside a known ATS, learn only when the page looks like an
  // application and the candidate engaged with the widget here (or uploaded a
  // resume).
  if (!shouldLearnFromPage({
    ats,
    applicationRelevantFields: descriptors.filter(isApplicationRelevantField).length,
    widgetEngaged: widgetEngagedByUser,
    hasResumeUpload: hasResumeUploadField(),
  })) return;

  try {
    chrome.runtime.sendMessage(
      {
        action: "REMEMBER_ANSWERS",
        payload: {
          siteUrl: window.location.href,
          ats,
          // Untrusted page values stay scoped to the site they came from.
          scope: "site",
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

if (isTopFrame) {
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

let resizeTimer: number | undefined;
window.addEventListener("resize", () => {
  if (resizeTimer) window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (!widgetReady || !widgetState) return;

    const clamped = clampWidgetPosition(widgetState.x, widgetState.y);
    widgetState = { ...widgetState, ...clamped };
    applyWidgetPosition();
    void saveWidgetState();
  }, 150);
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

function ensureWidget(): Promise<void> {
  // The page can delete the host (SPA re-render, DOM sweep), so a "ready" flag
  // alone is not enough - the host must still be in the document.
  if (widgetReady && widgetHost?.isConnected) return Promise.resolve();

  if (!widgetHost?.isConnected) {
    // The old host (and its frame) are gone; allow a clean rebuild.
    frameRequested = false;
    widgetFrame = null;
  }

  widgetReady = false;

  if (!widgetInitPromise) {
    widgetInitPromise = initWidget()
      .then(() => {
        // Release the cache so a later call can re-init if the host is removed.
        widgetInitPromise = null;
      })
      .catch((error) => {
        widgetInitPromise = null;
        throw error;
      });
  }

  return widgetInitPromise;
}

async function initWidget() {
  if (!document.body) throw new Error("Document body is not available");

  widgetState = await loadWidgetState();

  const host = document.createElement("div");
  host.id = WIDGET_HOST_ID;
  widgetHost = host;

  // Closed: page scripts cannot reach into the widget or tamper with it.
  const shadowRoot = host.attachShadow({ mode: "closed" });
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
  widgetPanel.setAttribute("aria-modal", "true");
  widgetPanel.setAttribute("aria-label", "AI Job Autofill");
  // Focus lands here until the frame exists.
  widgetPanel.tabIndex = -1;

  viewport.appendChild(bubbleButton);
  viewport.appendChild(widgetPanel);
  shadowRoot.appendChild(style);
  shadowRoot.appendChild(viewport);
  document.documentElement.appendChild(host);

  bindWidgetEvents();
  applyWidgetPosition();
  // Open state is per-visit: position persists, but the panel always starts
  // minimized so the widget does not pop open on every page.
  setWidgetOpen(false, false);

  widgetReady = true;
}

let tabIdPromise: Promise<number | null> | null = null;

/** The tab hosting this content script, for per-tab review sessions. */
function resolveTabId(): Promise<number | null> {
  if (!tabIdPromise) {
    tabIdPromise = new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          { action: "GET_TAB_ID" },
          (response?: { tabId?: number | null }) => {
            void chrome.runtime.lastError;
            resolve(typeof response?.tabId === "number" ? response.tabId : null);
          },
        );
      } catch {
        resolve(null);
      }
    });
  }

  return tabIdPromise;
}

function ensureFrame() {
  if (!widgetPanel || frameRequested) return;

  frameRequested = true;

  void resolveTabId().then((tabId) => {
    const panel = widgetPanel;
    if (!panel) {
      frameRequested = false;
      return;
    }

    const params = new URLSearchParams({ pageUrl: window.location.href });
    if (tabId !== null) params.set("tabId", String(tabId));

    const frame = document.createElement("iframe");
    frame.className = "frame";
    frame.src = `${WIDGET_IFRAME_URL}&${params.toString()}`;
    frame.title = "AI Job Autofill";
    // If the frame ever fails to load, allow a later retry instead of staying
    // stuck with a blank panel forever.
    frame.addEventListener("error", () => {
      frameRequested = false;
      frame.remove();
      if (widgetFrame === frame) widgetFrame = null;
    });

    widgetFrame = frame;
    panel.appendChild(frame);
    // The user opened the panel while the frame was being created.
    if (widgetState?.isOpen) frame.focus();
  });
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

  const releasePointer = (event: PointerEvent) => {
    try {
      bubbleButton?.releasePointerCapture(event.pointerId);
    } catch {
      // Capture may already be gone (element removed, pointercancel order).
    }
  };

  bubbleButton.addEventListener("pointerup", async (event: PointerEvent) => {
    if (pointerId !== event.pointerId) return;

    releasePointer(event);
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

    releasePointer(event);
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
  const midpoint = WIDGET_MARGIN + (maxX - WIDGET_MARGIN) / 2;
  const snappedX = widgetState.x < midpoint ? WIDGET_MARGIN : maxX;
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

  const wasOpen = widgetState.isOpen;
  widgetState = { ...widgetState, isOpen: nextOpen };
  widgetPanel.classList.toggle("open", nextOpen);
  bubbleButton?.setAttribute("aria-expanded", String(nextOpen));

  if (nextOpen) {
    // Opening the widget is the user's opt-in for learning what they typed.
    widgetEngagedByUser = true;
    ensureFrame();
    // Move focus into the panel; the frame may not exist yet.
    (widgetFrame ?? widgetPanel).focus();
  } else if (wasOpen) {
    // Return focus to the trigger so keyboard users are not dropped.
    bubbleButton?.focus();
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
  const defaults: WidgetState = {
    x: window.innerWidth - WIDGET_BUBBLE_SIZE - 24,
    y: window.innerHeight - WIDGET_BUBBLE_SIZE - 24,
    isOpen: false,
  };

  return new Promise((resolve) => {
    try {
      chrome.storage.local.get([WIDGET_STORAGE_KEY], (result) => {
        void chrome.runtime.lastError;
        const storedState = result?.[WIDGET_STORAGE_KEY] as
          | Partial<WidgetState>
          | undefined;

        const x = Number.isFinite(storedState?.x) ? storedState!.x! : defaults.x;
        const y = Number.isFinite(storedState?.y) ? storedState!.y! : defaults.y;

        // Only position is restored; open state is per-visit.
        resolve({ ...defaults, ...clampWidgetPosition(x, y) });
      });
    } catch {
      resolve(defaults);
    }
  });
}

function saveWidgetState(): Promise<void> {
  if (!widgetState) return Promise.resolve();

  return new Promise((resolve) => {
    try {
      chrome.storage.local.set(
        { [WIDGET_STORAGE_KEY]: { x: widgetState!.x, y: widgetState!.y } },
        () => {
          void chrome.runtime.lastError;
          resolve();
        },
      );
    } catch {
      resolve();
    }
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

  if (!document.body) return "";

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

  return (document.body.innerText || "").substring(0, 10000);
}

type FormElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * Walks the light DOM and open shadow roots. Native `querySelectorAll` stops
 * at every shadow boundary, and many ATS widgets are web components. Frames
 * are handled separately by the per-frame scan aggregation.
 */
function collectFormElements(
  root: Document | ShadowRoot,
  collected: FormElement[] = [],
): FormElement[] {
  root
    .querySelectorAll<FormElement>("input, textarea, select")
    .forEach((el) => collected.push(el));

  root.querySelectorAll("*").forEach((el) => {
    if (el.shadowRoot) {
      collectFormElements(el.shadowRoot, collected);
    }
  });

  // Frames are not traversed here: with all_frames every frame runs its own
  // content script, and the background merges per-frame scans.

  return collected;
}

const elementIdentities = new WeakMap<Element, number>();
let elementIdentityCounter = 0;

function elementIdentity(element: Element | null) {
  if (!element) return "none";

  let identity = elementIdentities.get(element);
  if (identity === undefined) {
    elementIdentityCounter += 1;
    identity = elementIdentityCounter;
    elementIdentities.set(element, identity);
  }

  return `el-${identity}`;
}

function isVisibleFormField(el: FormElement) {
  if (isCredentialField(el)) return false;
  if (el.matches(":disabled")) return false;
  if (el.hasAttribute("readonly")) return false;
  if (
    el.type === "hidden" ||
    el.type === "submit" ||
    el.type === "button" ||
    el.type === "image" ||
    el.type === "file" ||
    el.type === "search"
  ) {
    return false;
  }
  if (el.closest('[aria-hidden="true"]')) return false;
  if (el.getClientRects().length === 0) return false;

  const view = el.ownerDocument.defaultView;
  if (!view) return false;

  const style = view.getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden";
}

function radioGroupKey(radio: HTMLInputElement, index: number) {
  if (radio.name) {
    return `name:${radio.name}::${elementIdentity(radio.form)}::${elementIdentity(radio.ownerDocument.documentElement)}`;
  }

  const container = radio.closest("fieldset, [role='radiogroup']");
  return container ? `container:${elementIdentity(container)}` : `solo:${index}`;
}

/**
 * All radios that belong to the same scanned group, found by their shared
 * dataset id so shadow roots and frames are covered.
 */
function radioGroupElements(anyRadio: HTMLInputElement) {
  const groupId = anyRadio.dataset[WIDGET_DATASET_KEY];
  if (!groupId) return [anyRadio];

  return collectFormElements(anyRadio.ownerDocument).filter(
    (el): el is HTMLInputElement =>
      el.tagName === "INPUT" &&
      (el as HTMLInputElement).type === "radio" &&
      el.dataset[WIDGET_DATASET_KEY] === groupId,
  );
}

let fieldElementIndex = new Map<string, FormElement>();

/** Set by scanFields so the scan response can tell the user about a cap. */
let scanTruncated = false;

function scanFields(): FieldDescriptor[] {
  fieldElementIndex = new Map();
  scanTruncated = false;

  const radioGroups = new Map<
    string,
    { first: HTMLInputElement; radios: HTMLInputElement[] }
  >();
  const radioOrder: string[] = [];
  const descriptors: FieldDescriptor[] = [];

  // Group every radio, including hidden ones: a hidden checked radio still
  // answers the question and must not look blank. Visibility only decides
  // whether the group is offered at all, and what can be clicked.
  collectFormElements(document).forEach((el, index) => {
    if (descriptors.length >= MAX_SCAN_FIELDS) {
      scanTruncated = true;
      return;
    }

    if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "radio") {
      const radio = el as HTMLInputElement;
      const groupKey = radioGroupKey(radio, index);
      const group = radioGroups.get(groupKey);

      if (group) {
        group.radios.push(radio);
      } else {
        radioGroups.set(groupKey, { first: radio, radios: [radio] });
        radioOrder.push(groupKey);
      }
      return;
    }

    if (isVisibleFormField(el)) {
      descriptors.push(describeField(el));
    }
  });

  for (const groupKey of radioOrder) {
    if (descriptors.length >= MAX_SCAN_FIELDS) {
      scanTruncated = true;
      break;
    }
    const group = radioGroups.get(groupKey)!;
    if (!group.radios.some((radio) => isVisibleFormField(radio))) continue;
    descriptors.push(describeRadioGroup(group.first, group.radios));
  }

  const seenIds = new Set<string>();
  const unique = descriptors.filter((descriptor) => {
    if (seenIds.has(descriptor.id)) return false;
    seenIds.add(descriptor.id);
    return true;
  });

  if (unique.length > MAX_SCAN_FIELDS) scanTruncated = true;
  return unique.slice(0, MAX_SCAN_FIELDS);
}

function describeField(el: FormElement): FieldDescriptor {
  const label = resolveFieldLabel(el);
  const context = collectFieldContext(el);
  const group = collectFieldGroup(el, label);
  // Stable per element across scans, unique even when ids/names repeat.
  const fieldId =
    el.dataset[WIDGET_DATASET_KEY] ?? `field-${createFieldToken()}`;
  el.dataset[WIDGET_DATASET_KEY] = fieldId;
  fieldElementIndex.set(fieldId, el);

  return {
    id: fieldId,
    tagName: el.tagName,
    type: el.type,
    name: el.name,
    placeholder: (
      "placeholder" in el ? (el as HTMLInputElement).placeholder : ""
    ).slice(0, MAX_FIELD_LABEL_LENGTH),
    label: label.slice(0, MAX_FIELD_LABEL_LENGTH),
    required: el.required || el.getAttribute("aria-required") === "true",
    options:
      el.tagName === "SELECT"
        ? Array.from((el as HTMLSelectElement).options)
            .slice(0, MAX_FIELD_OPTIONS)
            .map((option) => ({
              value: option.value.slice(0, MAX_OPTION_TEXT_LENGTH),
              text: (option.textContent?.trim() || "").slice(
                0,
                MAX_OPTION_TEXT_LENGTH,
              ),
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

function describeRadioGroup(
  firstRadio: HTMLInputElement,
  radios: HTMLInputElement[],
): FieldDescriptor {
  const options = radios.slice(0, MAX_FIELD_OPTIONS).map((radio) => ({
    value: radio.value.slice(0, MAX_OPTION_TEXT_LENGTH),
    text: (getControlLabel(radio) || radio.value).slice(0, MAX_OPTION_TEXT_LENGTH),
  }));

  const label = (
    firstRadio.closest("fieldset")?.querySelector("legend")?.textContent?.trim() ||
    firstRadio.getAttribute("aria-label") ||
    labelledTextFor(firstRadio) ||
    containerHeuristicLabel(firstRadio)
  ).slice(0, MAX_FIELD_LABEL_LENGTH);

  // Reuse an id only when the whole group shares it: after a radio moves
  // between groups, reusing the old id would make two groups collide.
  const sharedId = firstRadio.dataset[WIDGET_DATASET_KEY];
  const fieldId =
    sharedId &&
    radios.every((radio) => radio.dataset[WIDGET_DATASET_KEY] === sharedId)
      ? sharedId
      : `radio-${createFieldToken()}`;
  for (const radio of radios) {
    radio.dataset[WIDGET_DATASET_KEY] = fieldId;
  }
  fieldElementIndex.set(fieldId, firstRadio);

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

function labelledTextFor(el: FormElement) {
  if (!el.id) return "";

  const labelEl = el.ownerDocument.querySelector(
    `label[for="${cssEscape(el.id)}"]`,
  );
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
      label = labelledByIds(labeledBy, el.ownerDocument);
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

function labelledByIds(ids: string, doc: Document = document) {
  return ids
    .split(/\s+/)
    .map((id) => doc.getElementById(id)?.textContent?.trim() || "")
    .filter(Boolean)
    .join(" ");
}

/**
 * Sets the value of a field, attempting to bypass React/Vue/Angular state traps
 * by using the native prototype setters and firing appropriate events.
 */
export function setFieldValue(fieldId: string, value: string) {
  const el = resolveFieldElement(fieldId);
  if (!el) return false;

  // Defense in depth: credentials are excluded at scan time, but never fill one.
  if (isCredentialField(el)) return false;

  // The element may have been disabled (directly or via a fieldset) or made
  // read-only since the scan.
  const control = el as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  if (el.matches(":disabled") || ("readOnly" in control && control.readOnly)) {
    return false;
  }

  // Tag/type checks, not `instanceof`: iframe elements belong to another realm.
  if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "radio") {
    return applyRadioValue(el as HTMLInputElement, value);
  }

  if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "checkbox") {
    const checkbox = el as HTMLInputElement;
    const shouldBeChecked = ["true", "yes", "sim", "1"].includes(
      value.trim().toLowerCase(),
    );

    if (checkbox.checked !== shouldBeChecked) {
      checkbox.click();
      // A disabled or framework-controlled box may refuse the click.
      if (checkbox.checked !== shouldBeChecked) return false;
    }

    checkbox.dispatchEvent(new Event("input", { bubbles: true }));
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    // The page can flip the box back while handling the events.
    return checkbox.checked === shouldBeChecked;
  }

  if (el.tagName === "SELECT") {
    const select = el as HTMLSelectElement;
    const desired = value.trim().toLowerCase();
    const index = Array.from(select.options).findIndex(
      (option) =>
        option.value.trim().toLowerCase() === desired ||
        (option.textContent ?? "").trim().toLowerCase() === desired,
    );

    // Setting an unmatched value silently clears a native select, so refuse.
    if (index < 0) return false;

    select.selectedIndex = index;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return select.selectedIndex === index;
  }

  // Native setters bypass React/Vue value traps. Resolve them from the
  // element's own realm so elements inside iframes work too.
  const view = el.ownerDocument.defaultView;
  const nativeInputValueSetter = view
    ? Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, "value")?.set
    : undefined;
  const nativeTextAreaValueSetter = view
    ? Object.getOwnPropertyDescriptor(view.HTMLTextAreaElement.prototype, "value")?.set
    : undefined;
  const setter =
    el.tagName === "TEXTAREA" ? nativeTextAreaValueSetter : nativeInputValueSetter;

  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }

  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));

  // The page's own listeners can revert or reject the value: only report
  // success when something close to the requested value is really there.
  return normalizeAppliedValue(el.value ?? "") === normalizeAppliedValue(value);
}

/** Compares applied values while tolerating masks/formatting added by the page. */
function normalizeAppliedValue(value: string) {
  return value.replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function applyRadioValue(anyRadioInGroup: HTMLInputElement, value: string) {
  // Only enabled, rendered radios are clickable targets.
  const radios = radioGroupElements(anyRadioInGroup).filter(
    (radio) => !radio.disabled && radio.getClientRects().length > 0,
  );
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
    if (!target.checked) return false;
  }

  target.dispatchEvent(new Event("input", { bubbles: true }));
  target.dispatchEvent(new Event("change", { bubbles: true }));

  return target.checked;
}

function resolveFieldElement(fieldId: string): FormElement | null {
  const cached = fieldElementIndex.get(fieldId);
  if (cached?.isConnected) return cached;

  for (const el of collectFormElements(document)) {
    if (el.dataset[WIDGET_DATASET_KEY] === fieldId) {
      fieldElementIndex.set(fieldId, el);
      return el;
    }
  }

  return null;
}

function highlightField(fieldId: string) {
  const el = resolveFieldElement(fieldId);
  if (!el) return false;

  clearHighlight();

  highlightedElement = el as HTMLElement;
  highlightedOutline = el.style.outline;
  highlightedOutlineOffset = el.style.outlineOffset;

  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.style.outline = "2px solid #2563eb";
  el.style.outlineOffset = "2px";

  highlightTimer = window.setTimeout(() => {
    clearHighlight();
  }, 1800);

  return true;
}

function clearHighlight() {
  window.clearTimeout(highlightTimer);

  if (highlightedElement) {
    highlightedElement.style.outline = highlightedOutline;
    highlightedElement.style.outlineOffset = highlightedOutlineOffset;
    highlightedElement = null;
  }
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

  return labelledByIds(describedBy, el.ownerDocument);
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

function detectComponentKind(el: FormElement) {
  if (el.tagName === "SELECT") return "native-select";
  if (el.tagName === "TEXTAREA") return "textarea";
  if (el.getAttribute("role") === "combobox") return "combobox";
  if (el.type === "checkbox") return "checkbox";
  if (el.type === "radio") return "radio";
  return "text-input";
}

function hostMatches(host: string, domain: string) {
  return host === domain || host.endsWith(`.${domain}`);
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

  // Substring selectors like [src*='lever.co'] also match clever.com, so
  // compare the parsed iframe host instead.
  const hasIframeHost = (domain: string) => {
    try {
      return Array.from(document.querySelectorAll("iframe[src]")).some((frame) => {
        try {
          const src = frame.getAttribute("src") ?? "";
          const hostname = new URL(src, frame.baseURI).hostname.toLowerCase();
          return hostMatches(hostname, domain);
        } catch {
          return false;
        }
      });
    } catch {
      return false;
    }
  };

  if (hostMatches(host, "myworkdayjobs.com") || hostMatches(host, "workday.com")) {
    return "workday";
  }
  if (hostMatches(host, "greenhouse.io") || hasIframeHost("greenhouse.io")) {
    return "greenhouse";
  }
  if (hostMatches(host, "lever.co") || hasIframeHost("lever.co") || has("#apply-form")) {
    return "lever";
  }
  if (hostMatches(host, "ashbyhq.com") || hasIframeHost("ashbyhq.com")) {
    return "ashby";
  }
  if (hostMatches(host, "smartrecruiters.com") || hasIframeHost("smartrecruiters.com")) {
    return "smartrecruiters";
  }
  if (hostMatches(host, "workable.com") || hasIframeHost("workable.com")) {
    return "workable";
  }
  if (hostMatches(host, "icims.com") || hasIframeHost("icims.com")) {
    return "icims";
  }
  if (hostMatches(host, "taleo.net") || hasIframeHost("taleo.net")) {
    return "taleo";
  }
  if (
    hostMatches(host, "successfactors.com") ||
    hostMatches(host, "successfactors.eu") ||
    hostMatches(host, "sapsf.eu")
  ) {
    return "successfactors";
  }
  if (hostMatches(host, "bamboohr.com")) {
    return "bamboohr";
  }
  if (hostMatches(host, "jobvite.com")) {
    return "jobvite";
  }
  if (hostMatches(host, "personio.de") || hostMatches(host, "personio.com")) {
    return "personio";
  }
  if (hostMatches(host, "teamtailor.com")) {
    return "teamtailor";
  }
  if (hostMatches(host, "recruitee.com")) {
    return "recruitee";
  }
  if (hostMatches(host, "breezy.hr")) {
    return "breezy";
  }
  if (hostMatches(host, "jazzhr.com")) {
    return "jazzhr";
  }
  if (hostMatches(host, "comeet.com")) {
    return "comeet";
  }
  if (hostMatches(host, "pinpointhq.com")) {
    return "pinpoint";
  }
  if (hostMatches(host, "rippling.com")) {
    return "rippling";
  }

  return "generic";
}
