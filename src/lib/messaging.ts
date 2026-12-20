import type { FillSuggestion, FieldDescriptor, StructuredProfile } from "./types";

export type ScanFieldsResponse = {
  fields: FieldDescriptor[];
  /** True when the page had more fields than MAX_SCAN_FIELDS. */
  truncated?: boolean;
  jobDescription: string;
  pageTitle: string;
  siteUrl: string;
  ats: string;
};

export type FillFormResponse = {
  success: boolean;
  suggestions?: FillSuggestion[];
  error?: string;
};

export type GenerateProfileResponse = {
  success: boolean;
  profile?: StructuredProfile;
  generatedAt?: string;
  error?: string;
};

export type RememberAnswersResponse = {
  success: boolean;
  remembered: number;
  skipped: number;
};

const RUNTIME_MESSAGE_TIMEOUT_MS = 120_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function getActiveTab(): Promise<chrome.tabs.Tab> {
  return new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      const activeTab = tabs[0];

      if (!activeTab?.id) {
        reject(new Error("No active tab found"));
        return;
      }

      resolve(activeTab);
    });
  });
}

export function getTab(tabId: number): Promise<chrome.tabs.Tab | null> {
  return new Promise((resolve) => {
    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError) {
        // A closed tab is an expected outcome, not a transport failure.
        resolve(null);
        return;
      }

      resolve(tab ?? null);
    });
  });
}

export function sendRuntimeMessage<TResponse>(message: unknown) {
  return withTimeout(
    new Promise<TResponse>((resolve, reject) => {
      chrome.runtime.sendMessage(message, (response: TResponse) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }

        resolve(response);
      });
    }),
    RUNTIME_MESSAGE_TIMEOUT_MS,
    "The extension backend did not respond in time.",
  );
}

export function scanTabPage(tabId: number): Promise<ScanFieldsResponse> {
  return sendRuntimeMessage<ScanFieldsResponse>({
    action: "SCAN_ALL_FRAMES",
    payload: { tabId },
  });
}

export function applyFieldValue(tabId: number, fieldId: string, value: string) {
  return sendRuntimeMessage<{ success: boolean }>({
    action: "APPLY_FIELD_VALUE",
    payload: { tabId, fieldId, value },
  });
}

export function highlightFieldOnPage(tabId: number, fieldId: string) {
  return sendRuntimeMessage<{ success: boolean }>({
    action: "HIGHLIGHT_FIELD_ON_PAGE",
    payload: { tabId, fieldId },
  });
}

export function rememberAnswers(
  siteUrl: string,
  ats: string,
  answers: Array<{
    label: string;
    value: string;
    riskLevel: "low" | "medium" | "high";
  }>,
  // Site scope by default: promoting an answer to every site is an explicit
  // user choice, never a side effect of applying a form.
  scope: "global" | "site" = "site",
) {
  return sendRuntimeMessage<RememberAnswersResponse>({
    action: "REMEMBER_ANSWERS",
    payload: { siteUrl, ats, scope, answers },
  });
}

export function normalizeDomain(siteUrl: string) {
  try {
    return new URL(siteUrl).hostname;
  } catch {
    return "unknown";
  }
}