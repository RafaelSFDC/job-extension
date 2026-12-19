/**
 * Persistent answer memory, owned exclusively by the extension's service worker.
 *
 * Isolation matters here: this module must never be imported by the content
 * script. A content script runs in an isolated world but shares the *page's*
 * origin, so an IndexedDB handle opened there writes into the storage of the
 * site being filled. That data would be readable by the page and by any
 * extension with page read access. Only the background and extension pages may
 * call this.
 *
 * IndexedDB itself gives the same per-extension isolation as
 * `chrome.storage.local` — keyed by extension ID, unreadable by other
 * extensions. The difference is indexed queries and transactions, which is what
 * resolving a value per site per field actually needs.
 */

import type { FieldDescriptor } from "./types";

const DB_NAME = "job-extension";
const DB_VERSION = 1;
const ANSWERS_STORE = "answers";

export type AnswerScope = "global" | "site";

export type AnswerRecord = {
  /** `${scope}:${fieldKey}` for global, `${scope}:${domain}::${ats}:${fieldKey}` for site. */
  key: string;
  scope: AnswerScope;
  /** Normalized label. Stable across sessions, unlike the per-scan field id. */
  fieldKey: string;
  label: string;
  value: string;
  riskLevel: FieldDescriptor["riskLevel"];
  source: "applied" | "observed";
  updatedAt: number;
  lastUsedAt: number;
  /** Sites where this answer was reused, for transparency in the data view. */
  usedOn: string[];
};

export type SiteRef = {
  domain: string;
  ats: string;
};

export type UpsertAnswerInput = {
  scope: AnswerScope;
  fieldKey: string;
  label: string;
  value: string;
  riskLevel: FieldDescriptor["riskLevel"];
  source: AnswerRecord["source"];
};

/**
 * High-risk fields are never written. Salary, sponsorship, work authorization
 * and consent answers are specific to one application and are the most
 * sensitive thing a candidate would not expect an extension to keep on disk.
 */
export const PERSISTABLE_RISK_LEVELS: ReadonlyArray<FieldDescriptor["riskLevel"]> =
  ["low", "medium"];

const MAX_VALUE_LENGTH = 2000;

function isPersistedRiskLevel(
  riskLevel: FieldDescriptor["riskLevel"],
): riskLevel is "low" | "medium" {
  return PERSISTABLE_RISK_LEVELS.includes(riskLevel);
}

/**
 * Stable key for matching a field across sessions. `fieldId` is unusable here:
 * it falls back to a fresh UUID on every scan when a field has no id or name.
 */
export function normalizeFieldKey(label: string) {
  return label
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 120);
}

export function siteScopeKey({ domain, ats }: SiteRef) {
  return `${domain}::${ats}`;
}

function globalRecordKey(fieldKey: string) {
  return `global:${fieldKey}`;
}

function siteRecordKey(site: SiteRef, fieldKey: string) {
  return `site:${siteScopeKey(site)}:${fieldKey}`;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(ANSWERS_STORE)) {
        const store = db.createObjectStore(ANSWERS_STORE, { keyPath: "key" });
        store.createIndex("by_scope", "scope", { unique: false });
        store.createIndex("by_fieldKey", "fieldKey", { unique: false });
        store.createIndex("by_updatedAt", "updatedAt", { unique: false });
        store.createIndex(
          "by_scope_fieldKey",
          ["scope", "fieldKey"],
          { unique: false },
        );
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  // Let the next call retry instead of caching a rejected promise forever.
  dbPromise.catch(() => {
    dbPromise = null;
  });

  return dbPromise;
}

function runTransaction<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(ANSWERS_STORE, mode);
        const request = work(transaction.objectStore(ANSWERS_STORE));

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        transaction.onabort = () => reject(transaction.error);
      }),
  );
}

function putRecord(record: AnswerRecord): Promise<unknown> {
  return runTransaction("readwrite", (store) => store.put(record));
}

function getRecord(key: string): Promise<AnswerRecord | undefined> {
  return runTransaction("readonly", (store) => store.get(key));
}

function getAllRecords(): Promise<AnswerRecord[]> {
  return runTransaction("readonly", (store) => store.getAll());
}

export async function getGlobalAnswer(
  fieldKey: string,
): Promise<AnswerRecord | undefined> {
  try {
    return await getRecord(globalRecordKey(fieldKey));
  } catch {
    return undefined;
  }
}

export async function getSiteAnswer(
  site: SiteRef,
  fieldKey: string,
): Promise<AnswerRecord | undefined> {
  try {
    return await getRecord(siteRecordKey(site, fieldKey));
  } catch {
    return undefined;
  }
}

/**
 * Writes an answer to both layers. The global copy is what stops a candidate
 * from starting from zero on every new company: an answer learned on one
 * application becomes available everywhere.
 */
export async function rememberAnswer(
  input: UpsertAnswerInput,
  site: SiteRef,
): Promise<boolean> {
  if (!isPersistedRiskLevel(input.riskLevel)) return false;

  const fieldKey = normalizeFieldKey(input.label);
  const value = input.value.trim();

  if (!fieldKey || !value) return false;

  const now = Date.now();
  const trimmedValue = value.slice(0, MAX_VALUE_LENGTH);

  try {
    const globalKey = globalRecordKey(fieldKey);
    const existingGlobal = await getRecord(globalKey);

    await putRecord({
      ...(existingGlobal ?? {
        key: globalKey,
        scope: "global",
        usedOn: [],
      }),
      fieldKey,
      label: input.label,
      value: trimmedValue,
      riskLevel: input.riskLevel,
      source: input.source,
      updatedAt: now,
      lastUsedAt: now,
      usedOn: dedupeUsedOn(existingGlobal?.usedOn, siteScopeKey(site)),
    } as AnswerRecord);

    const siteKey = siteRecordKey(site, fieldKey);
    const existingSite = await getRecord(siteKey);

    await putRecord({
      ...(existingSite ?? {
        key: siteKey,
        scope: "site",
        usedOn: [],
      }),
      fieldKey,
      label: input.label,
      value: trimmedValue,
      riskLevel: input.riskLevel,
      source: input.source,
      updatedAt: now,
      lastUsedAt: now,
      usedOn: [siteScopeKey(site)],
    } as AnswerRecord);

    return true;
  } catch {
    return false;
  }
}

function dedupeUsedOn(existing: string[] | undefined, siteKey: string) {
  return Array.from(new Set([...(existing ?? []), siteKey])).slice(-20);
}

export async function listAnswers(): Promise<AnswerRecord[]> {
  try {
    const records = await getAllRecords();
    return records.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function deleteAnswer(key: string): Promise<void> {
  try {
    await runTransaction("readwrite", (store) => store.delete(key));
  } catch {
    // Nothing to do if the store is unavailable.
  }
}

/**
 * Removes a global answer and every site copy derived from it, so the data
 * view can offer a single "forget this field" action.
 */
export async function forgetField(fieldKey: string): Promise<void> {
  try {
    const records = await getAllRecords();
    await Promise.all(
      records
        .filter((record) => record.fieldKey === fieldKey)
        .map((record) => deleteAnswer(record.key)),
    );
  } catch {
    // Nothing to do if the store is unavailable.
  }
}

export async function clearAnswers(): Promise<void> {
  try {
    await runTransaction("readwrite", (store) => store.clear());
  } catch {
    // Nothing to do if the store is unavailable.
  }
}