import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";

const site = { domain: "jobs.example.com", ats: "generic" };

beforeEach(() => {
  // Fresh module state and a fresh database per test.
  vi.resetModules();
  globalThis.indexedDB = new IDBFactory();
});

async function loadDb() {
  return import("./answers-db");
}

function answer(overrides: Record<string, unknown> = {}) {
  return {
    scope: "site" as const,
    fieldKey: "",
    label: "First name",
    value: "Ana",
    riskLevel: "low" as const,
    source: "applied" as const,
    ...overrides,
  };
}

describe("answers-db memory", () => {
  it("stores a site answer and resolves it per site", async () => {
    const db = await loadDb();

    expect(await db.rememberAnswer(answer(), site)).toBe(true);
    expect((await db.getSiteAnswer(site, "first name"))?.value).toBe("Ana");
    expect(await db.getGlobalAnswer("first name")).toBeUndefined();
  });

  it("never stores high-risk or sensitive answers", async () => {
    const db = await loadDb();

    expect(
      await db.rememberAnswer(answer({ label: "Expected salary", riskLevel: "high" }), site),
    ).toBe(false);
    expect(
      await db.rememberAnswer(answer({ label: "Social Security Number" }), site),
    ).toBe(false);
    expect(await db.getSiteAnswer(site, "expected salary")).toBeUndefined();
    expect(await db.getSiteAnswer(site, "social security number")).toBeUndefined();
  });

  it("replaces the global value on an explicit global write", async () => {
    const db = await loadDb();

    await db.rememberAnswer(answer({ scope: "global", label: "Phone", value: "111" }), site);
    await db.rememberAnswer(answer({ scope: "global", label: "Phone", value: "222" }), site);

    expect((await db.getGlobalAnswer("phone"))?.value).toBe("222");
  });

  it("promotes a stored answer to the global layer, replacing it", async () => {
    const db = await loadDb();

    await db.rememberAnswer(answer({ scope: "global", label: "City", value: "Old" }), site);
    await db.rememberAnswer(answer({ label: "City", value: "New" }), site);

    const siteRecord = (await db.listAnswers()).find(
      (record: { scope: string; fieldKey: string }) =>
        record.scope === "site" && record.fieldKey === "city",
    );
    if (!siteRecord) throw new Error("site record was not stored");

    expect(await db.promoteToGlobal(siteRecord)).toBe(true);
    expect((await db.getGlobalAnswer("city"))?.value).toBe("New");
  });

  it("refuses to promote sensitive answers", async () => {
    const db = await loadDb();

    expect(
      await db.promoteToGlobal({
        key: "site:x::y:date of birth",
        scope: "site",
        fieldKey: "date of birth",
        label: "Date of birth",
        value: "1990-01-01",
        riskLevel: "low",
        source: "applied",
        updatedAt: 0,
        lastUsedAt: 0,
        usedOn: [],
      }),
    ).toBe(false);
  });

  it("forgets a field across scopes", async () => {
    const db = await loadDb();

    await db.rememberAnswer(answer({ label: "Email", value: "a@b.c" }), site);
    await db.rememberAnswer(answer({ scope: "global", label: "Email", value: "a@b.c" }), site);

    expect(await db.forgetField("email")).toBe(true);
    expect(await db.getSiteAnswer(site, "email")).toBeUndefined();
    expect(await db.getGlobalAnswer("email")).toBeUndefined();
  });

  it("clears every stored answer", async () => {
    const db = await loadDb();

    await db.rememberAnswer(answer(), site);
    expect(await db.clearAnswers()).toBe(true);
    expect(await db.listAnswers()).toEqual([]);
  });

  it("replaces every stored answer", async () => {
    const db = await loadDb();

    await db.rememberAnswer(answer({ label: "Old", value: "Old" }), site);

    const replaced = await db.replaceAnswers([
      {
        key: "global:first name",
        scope: "global",
        fieldKey: "first name",
        label: "First name",
        value: "New",
        riskLevel: "low",
        source: "observed",
        updatedAt: 2,
        lastUsedAt: 2,
        usedOn: [],
      },
    ]);

    expect(replaced).toBe(true);
    const records = await db.listAnswers();
    expect(records).toHaveLength(1);
    expect(records[0].value).toBe("New");
  });
});
