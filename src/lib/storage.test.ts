import { describe, expect, it } from "vitest";

import { getStorageState, saveStorageState } from "./storage";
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
});
