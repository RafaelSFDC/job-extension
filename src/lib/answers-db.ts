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

/**
 * Independent of the sender's risk classification: even if a field is
 * misclassified as low risk, an identifier, credential, payment, health or
 * EEO label is never written to disk.
 */
const SENSITIVE_LABEL_PATTERN =
  /(password|passcode|one[- ]?time|otp|security code|ssn|social security|passport|national id|tax id|driver'?s? licen[cs]e|\bbank\b|routing|iban|credit card|card number|cvv|cvc|date of birth|birth date|\bdob\b|gender|race|ethnicity|veteran|disability|marital|criminal)/i;

function isPersistedRiskLevel(
  riskLevel: FieldDescriptor["riskLevel"],
): riskLevel is "low" | "medium" {
  return PERSISTABLE_RISK_LEVELS.includes(riskLevel);
}

function isSensitiveLabel(label: string) {
  return SENSITIVE_LABEL_PATTERN.test(label);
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

    request.onsuccess = () => {
      const db = request.result;
      // A future version bump in another context must not deadlock: close so
      // the other context can upgrade, and force a reopen on next use.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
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
        let result: T;

        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => reject(request.error);
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () =>
          reject(transaction.error ?? new Error("Storage transaction aborted"));
      }),
  );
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
 * Writes an answer to the site layer, and to the global layer only when the
 * caller explicitly asks for it. The global copy is what stops a candidate
 * from starting from zero on every new company, but it is also what could leak
 * one site's values into another, so it is opt-in. An explicit global write
 * replaces the previous value: that is how a corrected answer updates the
 * global layer instead of being stuck behind the first stored one forever.
 */
export async function rememberAnswer(
  input: UpsertAnswerInput,
  site: SiteRef,
): Promise<boolean> {
  if (!isPersistedRiskLevel(input.riskLevel)) return false;

  const fieldKey = normalizeFieldKey(input.label);
  const value = input.value.trim();

  if (!fieldKey || !value) return false;
  if (isSensitiveLabel(`${input.label} ${fieldKey}`)) return false;

  const now = Date.now();
  const trimmedValue = value.slice(0, MAX_VALUE_LENGTH);
  const siteScope = siteScopeKey(site);

  try {
    const db = await openDatabase();

    return await new Promise<boolean>((resolve, reject) => {
      const transaction = db.transaction(ANSWERS_STORE, "readwrite");
      const store = transaction.objectStore(ANSWERS_STORE);
      const globalKey = globalRecordKey(fieldKey);
      const siteKey = siteRecordKey(site, fieldKey);

      const globalRequest = store.get(globalKey);
      globalRequest.onsuccess = () => {
        const existingGlobal = globalRequest.result as AnswerRecord | undefined;

        if (input.scope === "global") {
          store.put({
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
            usedOn: dedupeUsedOn(existingGlobal?.usedOn, siteScope),
          } as AnswerRecord);
        }

        const siteRequest = store.get(siteKey);
        siteRequest.onsuccess = () => {
          const existingSite = siteRequest.result as AnswerRecord | undefined;

          store.put({
            ...(existingSite ?? { key: siteKey, scope: "site", usedOn: [] }),
            fieldKey,
            label: input.label,
            value: trimmedValue,
            riskLevel: input.riskLevel,
            source: input.source,
            updatedAt: now,
            lastUsedAt: now,
            usedOn: [siteScope],
          } as AnswerRecord);
        };
      };

      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Storage transaction aborted"));
    });
  } catch {
    return false;
  }
}

function dedupeUsedOn(existing: string[] | undefined, siteKey: string) {
  return Array.from(new Set([...(existing ?? []), siteKey])).slice(-20);
}

/**
 * Copies a stored answer into the global layer. Explicit user action from the
 * data view: it replaces whatever the global layer held, which is what lets a
 * corrected answer fix a wrong global value.
 */
export async function promoteToGlobal(record: AnswerRecord): Promise<boolean> {
  if (!isPersistedRiskLevel(record.riskLevel)) return false;
  if (isSensitiveLabel(`${record.label} ${record.fieldKey}`)) return false;

  const value = record.value.trim();
  if (!record.fieldKey || !value) return false;

  try {
    const db = await openDatabase();

    return await new Promise<boolean>((resolve, reject) => {
      const transaction = db.transaction(ANSWERS_STORE, "readwrite");
      const store = transaction.objectStore(ANSWERS_STORE);
      const key = globalRecordKey(record.fieldKey);
      const request = store.get(key);
      const now = Date.now();

      request.onsuccess = () => {
        const existing = request.result as AnswerRecord | undefined;
        store.put({
          ...(existing ?? { key, scope: "global", usedOn: [] }),
          fieldKey: record.fieldKey,
          label: record.label,
          value: value.slice(0, MAX_VALUE_LENGTH),
          riskLevel: record.riskLevel,
          source: record.source,
          updatedAt: now,
          lastUsedAt: now,
          usedOn: existing?.usedOn ?? [],
        } as AnswerRecord);
      };

      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Storage transaction aborted"));
    });
  } catch {
    return false;
  }
}

export async function listAnswers(): Promise<AnswerRecord[]> {
  try {
    const records = await getAllRecords();
    return records.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function deleteAnswer(key: string): Promise<boolean> {
  try {
    await runTransaction("readwrite", (store) => store.delete(key));
    return true;
  } catch {
    return false;
  }
}

/**
 * Removes a global answer and every site copy derived from it, so the data
 * view can offer a single "forget this field" action.
 */
export async function forgetField(fieldKey: string): Promise<boolean> {
  try {
    const records = await getAllRecords();
    const results = await Promise.all(
      records
        .filter((record) => record.fieldKey === fieldKey)
        .map((record) => deleteAnswer(record.key)),
    );
    return results.every(Boolean);
  } catch {
    return false;
  }
}

export async function clearAnswers(): Promise<boolean> {
  try {
    await runTransaction("readwrite", (store) => store.clear());
    return true;
  } catch {
    return false;
  }
}

export async function replaceAnswers(records: AnswerRecord[]): Promise<boolean> {
  try {
    const db = await openDatabase();

    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(ANSWERS_STORE, "readwrite");
      const store = transaction.objectStore(ANSWERS_STORE);

      store.clear();
      for (const record of records) store.put(record);

      transaction.oncomplete = () => resolve();
      transaction.onerror = () =>
        reject(transaction.error ?? new Error("Storage transaction aborted"));
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Storage transaction aborted"));
    });

    return true;
  } catch {
    return false;
  }
}