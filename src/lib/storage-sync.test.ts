import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_APP_STATE, type SiteHistoryEntry } from "./types";

type ChangeRecord = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type ChangeListener = (changes: ChangeRecord, areaName: string) => void;

/**
 * Minimal in-memory chrome.storage mock with asynchronous callbacks, which is
 * what makes interleaving observable.
 */
function installChromeStorageMock() {
  const listeners: ChangeListener[] = [];

  const createArea = (data: Record<string, unknown>, areaName: string) => ({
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
        for (const listener of listeners) listener(changes, areaName);
      }, 5);
    },
    remove(keys: string[], callback: () => void) {
      setTimeout(() => {
        for (const key of keys) delete data[key];
        callback();
      }, 5);
    },
  });

  const localData: Record<string, unknown> = {};
  const sessionData: Record<string, unknown> = {};

  (globalThis as unknown as { chrome: unknown }).chrome = {
    storage: {
      local: createArea(localData, "local"),
      session: createArea(sessionData, "session"),
      onChanged: {
        addListener: (listener: ChangeListener) => listeners.push(listener),
        removeListener: (listener: ChangeListener) => {
          const index = listeners.indexOf(listener);
          if (index >= 0) listeners.splice(index, 1);
        },
      },
    },
    runtime: { lastError: undefined },
    tabs: {
      onRemoved: { addListener: () => {}, removeListener: () => {} },
    },
  };

  return { localData, sessionData };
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

let mockData: {
  localData: Record<string, unknown>;
  sessionData: Record<string, unknown>;
};

describe("storage synchronization with a chrome mock", () => {
  beforeEach(() => {
    vi.resetModules();
    mockData = installChromeStorageMock();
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

  it("notifies subscribers with the merged state when another context writes", async () => {
    const { saveStorageState, subscribeStorageState } = await import("./storage");

    const received: Array<{ history: unknown[]; settings: { apiKey: string } }> = [];
    const unsubscribe = subscribeStorageState((state) =>
      received.push(state as (typeof received)[number]),
    );

    await saveStorageState({
      ...DEFAULT_APP_STATE,
      settings: { ...DEFAULT_APP_STATE.settings, apiKey: "secret-key" },
      history: [historyEntry("external")],
    });
    // Local and session writes each notify; the last state must be merged.
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(received.length).toBeGreaterThanOrEqual(1);
    const last = received[received.length - 1];
    expect(last.history).toHaveLength(1);
    expect(last.settings.apiKey).toBe("secret-key");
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

  it("keeps the API key out of local storage when session storage exists", async () => {
    const { getStorageState, saveStorageState } = await import("./storage");

    await saveStorageState({
      ...DEFAULT_APP_STATE,
      settings: {
        ...DEFAULT_APP_STATE.settings,
        apiKey: "secret-key",
      },
    });

    const persistedLocal = mockData.localData.appState as {
      settings: { apiKey: string };
    };
    expect(persistedLocal.settings.apiKey).toBe("");
    expect(mockData.sessionData.apiKey).toBe("secret-key");

    // Read back through the public API: the key is transparently restored.
    const state = await getStorageState();
    expect(state.settings.apiKey).toBe("secret-key");
  });
});
