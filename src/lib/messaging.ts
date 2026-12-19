import type { FillSuggestion, FieldDescriptor, StructuredProfile } from "./types";

export type ScanFieldsResponse = {
  fields: FieldDescriptor[];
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

function getActiveTab(): Promise<chrome.tabs.Tab> {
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

export async function getActiveTabId(): Promise<number> {
  const tab = await getActiveTab();
  return tab.id!;
}

export function sendMessageToTab<TResponse>(tabId: number, message: unknown) {
  return new Promise<TResponse>((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response: TResponse) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      resolve(response);
    });
  });
}

export function sendRuntimeMessage<TResponse>(message: unknown) {
  return new Promise<TResponse>((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response: TResponse) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      resolve(response);
    });
  });
}

export function scanActivePage(): Promise<ScanFieldsResponse> {
  return getActiveTabId().then((tabId) =>
    sendMessageToTab<ScanFieldsResponse>(tabId, { action: "SCAN_FOR_FIELDS" }),
  );
}

export function applyFieldValue(tabId: number, fieldId: string, value: string) {
  return sendMessageToTab<{ success: boolean }>(tabId, {
    action: "SET_FIELD_VALUE",
    payload: { fieldId, value },
  });
}

export function highlightFieldOnPage(tabId: number, fieldId: string) {
  return sendMessageToTab(tabId, {
    action: "HIGHLIGHT_FIELD",
    payload: { fieldId },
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
) {
  return sendRuntimeMessage<RememberAnswersResponse>({
    action: "REMEMBER_ANSWERS",
    payload: { siteUrl, ats, answers },
  });
}

export function normalizeDomain(siteUrl: string) {
  try {
    return new URL(siteUrl).hostname;
  } catch {
    return "unknown";
  }
}