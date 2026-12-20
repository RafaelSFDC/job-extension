import { beforeEach, describe, expect, it, vi } from "vitest";

import { installChromeMock } from "../test/chrome-mock";

const chromeMock = installChromeMock();

beforeEach(() => {
  vi.resetModules();
  chromeMock.local.data.clear();
  chromeMock.session.data.clear();
});

function historyEntry(key: string) {
  return {
    key,
    domain: "example.com",
    ats: "generic",
    lastRunAt: "2026-01-01T00:00:00Z",
    totalFieldsDetected: 1,
    totalSuggestions: 0,
    totalApplied: 0,
    failedFieldLabels: [],
    manuallyEditedFieldLabels: [],
  };
}

describe("storage with chrome.storage", () => {
  it("round-trips state and keeps the API key in session storage", async () => {
    const storage = await import("./storage");
    const { DEFAULT_APP_STATE } = await import("./types");

    const state = structuredClone(DEFAULT_APP_STATE);
    state.settings.apiKey = "secret-key";
    state.profile.rawSources.resume = "My resume";
    await storage.saveStorageState(state);

    expect(chromeMock.session.data.get("apiKey")).toBe("secret-key");
    const localState = chromeMock.local.data.get("appState") as {
      settings: { apiKey: string };
    };
    expect(localState.settings.apiKey).toBe("");

    const loaded = await storage.getStorageState();
    expect(loaded.settings.apiKey).toBe("secret-key");
    expect(loaded.profile.rawSources.resume).toBe("My resume");
  });

  it("serializes concurrent read-modify-write updates", async () => {
    const storage = await import("./storage");

    await Promise.all([
      storage.updateStorageState((state) => ({
        ...state,
        history: [...state.history, historyEntry("a")],
      })),
      storage.updateStorageState((state) => ({
        ...state,
        history: [...state.history, historyEntry("b")],
      })),
    ]);

    const final = await storage.getStorageState();
    expect(final.history.map((entry) => entry.key)).toEqual(["a", "b"]);
  });

  it("notifies subscribers about external writes", async () => {
    const storage = await import("./storage");
    const { DEFAULT_APP_STATE } = await import("./types");
    const listener = vi.fn();
    const unsubscribe = storage.subscribeStorageState(listener);

    chromeMock.local.area.set({ appState: structuredClone(DEFAULT_APP_STATE) });
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
    unsubscribe();

    expect(listener.mock.calls[0][0].version).toBe(1);
  });
});
