/**
 * Minimal in-memory `chrome` mock for unit tests.
 *
 * `storage.ts` and `content/index.ts` capture chrome handles at import time,
 * so tests install the mock first and then import the module under test
 * dynamically (with `vi.resetModules()` between cases).
 */
import { vi } from "vitest";

export type MockEvent = {
  addListener: (listener: (...args: never[]) => unknown) => void;
  removeListener: (listener: (...args: never[]) => unknown) => void;
  hasListener: (listener: (...args: never[]) => unknown) => boolean;
  emit: (...args: unknown[]) => void;
  listeners: Set<(...args: never[]) => unknown>;
};

export function createMockEvent(): MockEvent {
  const listeners = new Set<(...args: never[]) => unknown>();

  return {
    addListener: (listener) => {
      listeners.add(listener);
    },
    removeListener: (listener) => {
      listeners.delete(listener);
    },
    hasListener: (listener) => listeners.has(listener),
    emit: (...args) => {
      for (const listener of [...listeners]) {
        (listener as (...args: unknown[]) => unknown)(...args);
      }
    },
    listeners,
  };
}

type StorageKeys = string | string[] | Record<string, unknown> | null | undefined;

export type StorageAreaMock = {
  data: Map<string, unknown>;
  area: {
    get: (keys: StorageKeys, callback?: (items: Record<string, unknown>) => void) => void;
    set: (items: Record<string, unknown>, callback?: () => void) => void;
    remove: (keys: string | string[], callback?: () => void) => void;
    clear: (callback?: () => void) => void;
  };
};

function keyList(keys: StorageKeys): string[] | null {
  if (keys == null) return null;
  if (typeof keys === "string") return [keys];
  if (Array.isArray(keys)) return keys;
  return Object.keys(keys);
}

function createStorageArea(
  areaName: "local" | "session",
  onChanged: MockEvent,
): StorageAreaMock {
  const data = new Map<string, unknown>();

  const emit = (changes: Record<string, chrome.storage.StorageChange>) => {
    if (Object.keys(changes).length) onChanged.emit(changes, areaName);
  };

  return {
    data,
    area: {
      get: (keys, callback) => {
        const result: Record<string, unknown> = {};
        const wanted = keyList(keys);
        for (const key of wanted ?? [...data.keys()]) {
          if (data.has(key)) result[key] = data.get(key);
        }
        callback?.(result);
      },
      set: (items, callback) => {
        const changes: Record<string, chrome.storage.StorageChange> = {};
        for (const [key, value] of Object.entries(items)) {
          changes[key] = { oldValue: data.get(key), newValue: value };
          data.set(key, value);
        }
        callback?.();
        emit(changes);
      },
      remove: (keys, callback) => {
        const changes: Record<string, chrome.storage.StorageChange> = {};
        for (const key of typeof keys === "string" ? [keys] : keys) {
          if (!data.has(key)) continue;
          changes[key] = { oldValue: data.get(key), newValue: undefined };
          data.delete(key);
        }
        callback?.();
        emit(changes);
      },
      clear: (callback) => {
        data.clear();
        callback?.();
      },
    },
  };
}

export type ChromeMock = {
  chrome: Record<string, unknown>;
  local: StorageAreaMock;
  session: StorageAreaMock;
  runtimeMessage: MockEvent;
  storageChanged: MockEvent;
  tabsUpdated: MockEvent;
  tabsRemoved: MockEvent;
  actionClicked: MockEvent;
  sendMessage: ReturnType<typeof vi.fn>;
  tabsSendMessage: ReturnType<typeof vi.fn>;
  restore: () => void;
};

export function installChromeMock(): ChromeMock {
  const previous = (globalThis as { chrome?: unknown }).chrome;

  const runtimeMessage = createMockEvent();
  const storageChanged = createMockEvent();
  const tabsUpdated = createMockEvent();
  const tabsRemoved = createMockEvent();
  const actionClicked = createMockEvent();

  const local = createStorageArea("local", storageChanged);
  const session = createStorageArea("session", storageChanged);

  const sendMessage = vi.fn(
    (_message: unknown, callback?: (response?: unknown) => void) => {
      callback?.(undefined);
    },
  );
  const tabsSendMessage = vi.fn(
    (_tabId: number, _message: unknown, callback?: (response?: unknown) => void) => {
      callback?.(undefined);
    },
  );

  const chrome = {
    runtime: {
      id: "test-extension-id",
      lastError: undefined,
      getURL: (path: string) => `chrome-extension://test-extension-id/${path}`,
      getManifest: () => ({ manifest_version: 3 }),
      onMessage: runtimeMessage,
      onInstalled: createMockEvent(),
      sendMessage,
    },
    storage: {
      local: local.area,
      session: session.area,
      onChanged: storageChanged,
    },
    tabs: {
      onUpdated: tabsUpdated,
      onRemoved: tabsRemoved,
      sendMessage: tabsSendMessage,
      query: vi.fn((_info: unknown, callback?: (tabs: unknown[]) => void) => {
        const tabs = [{ id: 1, url: "https://example.com/apply" }];
        callback?.(tabs);
        return Promise.resolve(tabs);
      }),
      get: vi.fn(
        (tabId: number, callback?: (tab: unknown) => void) => {
          const tab = { id: tabId, url: "https://example.com/apply" };
          callback?.(tab);
          return Promise.resolve(tab);
        },
      ),
    },
    action: { onClicked: actionClicked },
  };

  (globalThis as { chrome?: unknown }).chrome = chrome;

  return {
    chrome,
    local,
    session,
    runtimeMessage,
    storageChanged,
    tabsUpdated,
    tabsRemoved,
    actionClicked,
    sendMessage,
    tabsSendMessage,
    restore: () => {
      (globalThis as { chrome?: unknown }).chrome = previous;
    },
  };
}

/** Invokes the first registered runtime.onMessage listener and awaits its reply. */
export function dispatchRuntimeMessage(
  event: MockEvent,
  request: unknown,
  sender: Record<string, unknown> = { id: "test-extension-id" },
): Promise<unknown> {
  return new Promise((resolve) => {
    const [listener] = [...event.listeners];
    if (!listener) {
      resolve(undefined);
      return;
    }

    const sendResponse = (response?: unknown) => resolve(response);
    const returned = (
      listener as unknown as (
        request: unknown,
        sender: unknown,
        respond: (response?: unknown) => void,
      ) => unknown
    )(request, sender, sendResponse);

    if (returned !== true) {
      // A synchronous listener either answered already or never will.
      queueMicrotask(() => resolve(undefined));
    }
  });
}
