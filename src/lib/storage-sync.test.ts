import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_APP_STATE, type SiteHistoryEntry } from "./types";

type ChangeRecord = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type ChangeListener = (changes: ChangeRecord, areaName: string) => void;

/**
 * Minimal in-memory chrome.storage.local mock with asynchronous callbacks,
 * which is what makes interleaving observable.
 */
function installChromeStorageMock() {
  const data: Record<string, unknown> = {};
  const listeners: ChangeListener[] = [];

  const storageArea = {
    get(keys: string[], callback: (result: Record<string, unknown>) => void) {
      setTimeout(() => {
        const result: Record<string, unknown> = {};
        for (const key of keys) {
          if (key in data) result[key] = data[key];
        }
        callback(result);
      }, 5);
    },
    set(items: Record<string, unknown>, callback: () => void) {
      setTimeout(() => {
        const changes: ChangeRecord = {};
        for (const [key, value] of Object.entries(items)) {
          changes[key] = { oldValue: data[key], newValue: value };
          data[key] = value;
        }
        callback();
        for (const listener of listeners) listener(changes, "local");
      }, 5);
    },
    remove(keys: string[], callback: () => void) {
      setTimeout(() => {
        for (const key of keys) delete data[key];
        callback();
      }, 5);
    },
  };

  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: storageArea,
      onChanged: {
        addListener: (listener: ChangeListener) => listeners.push(listener),
        removeListener: (listener: ChangeListener) => {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
        },
      },
    },
    runtime: { lastError: undefined },
  };
}

function historyEntry(key: string): SiteHistoryEntry {
  return {
    key,
    domain: "example.com",
    ats: "generic",
    lastRunAt: "2026-01-01T00:00:00Z",
    totalFieldsDetected: 1,
    totalSuggestions: 1,
    totalApplied: 1,
    failedFieldLabels: [],
    manuallyEditedFieldLabels: [],
  };
}

describe("storage synchronization with a chrome mock", () => {
  beforeEach(() => {
    vi.resetModules();
    installChromeStorageMock();
  });

  afterEach(() => {
    delete (globalThis as unknown as { chrome?: unknown }).chrome;
    vi.resetModules();
  });

  it("serializes concurrent read-modify-write updates instead of losing one", async () => {
    const { getStorageState, updateStorageState } = await import("./storage");

    // Without serialization both updates would read the same baseline and the
    // last write would win, leaving a single history entry.
    await Promise.all([
      updateStorageState((current) => ({
        ...current,
        history: [...current.history, historyEntry("first")],
      })),
      updateStorageState((current) => ({
        ...current,
        history: [...current.history, historyEntry("second")],
      })),
    ]);

    const final = await getStorageState();
    expect(final.history.map((entry) => entry.key)).toEqual(["first", "second"]);
  });

  it("notifies subscribers when another context writes", async () => {
    const { saveStorageState, subscribeStorageState } = await import("./storage");

    const received: unknown[] = [];
    const unsubscribe = subscribeStorageState((state) => received.push(state));

    await saveStorageState({
      ...DEFAULT_APP_STATE,
      history: [historyEntry("external")],
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(received).toHaveLength(1);
    unsubscribe();
  });

  it("stops notifying after unsubscribe", async () => {
    const { saveStorageState, subscribeStorageState } = await import("./storage");

    const received: unknown[] = [];
    const unsubscribe = subscribeStorageState((state) => received.push(state));
    unsubscribe();

    await saveStorageState(DEFAULT_APP_STATE);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(received).toHaveLength(0);
  });
});
