import { describe, expect, it } from "vitest";

import {
  getStorageState,
  saveStorageState,
  subscribeStorageState,
  updateStorageState,
} from "./storage";
import { DEFAULT_APP_STATE } from "./types";

// jsdom has no chrome.storage, so these exercise the no-extension fallback.
describe("storage without chrome.storage", () => {
  it("returns defaults on read", async () => {
    const state = await getStorageState();
    expect(state).toEqual(DEFAULT_APP_STATE);
  });

  it("resolves on write", async () => {
    await expect(saveStorageState(DEFAULT_APP_STATE)).resolves.toBeUndefined();
  });

  it("returns a fresh copy, not the shared default object", async () => {
    const first = await getStorageState();
    first.profile.rawSources.resume = "mutated";

    const second = await getStorageState();
    expect(second.profile.rawSources.resume).toBe("");
  });

  it("applies a read-modify-write mutator", async () => {
    const next = await updateStorageState((current) => ({
      ...current,
      history: [
        {
          key: "example.com::lever",
          domain: "example.com",
          ats: "lever",
          lastRunAt: "2026-01-01T00:00:00Z",
          totalFieldsDetected: 3,
          totalSuggestions: 2,
          totalApplied: 2,
          failedFieldLabels: [],
          manuallyEditedFieldLabels: [],
        },
      ],
    }));

    expect(next.history).toHaveLength(1);
    expect(next.history[0].key).toBe("example.com::lever");
  });

  it("serializes concurrent writes instead of interleaving them", async () => {
    const order: string[] = [];

    await Promise.all([
      updateStorageState((current) => {
        order.push("first");
        return current;
      }),
      updateStorageState((current) => {
        order.push("second");
        return current;
      }),
    ]);

    expect(order).toEqual(["first", "second"]);
  });

  it("returns a working unsubscribe when no chrome storage exists", () => {
    const unsubscribe = subscribeStorageState(() => {});
    expect(typeof unsubscribe).toBe("function");
    expect(() => unsubscribe()).not.toThrow();
  });
});
