import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";

const getHorizonUpdate = vi.hoisted(() => vi.fn());
vi.mock("../../horizon/horizon.service", () => ({ getHorizonUpdate }));

import { loadPilledHorizonUpdates, withHorizonUpdates } from "../chat.horizon";

const db = {} as Db;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const about = (n: number) => ({ role: "user", content: "Draft it", horizon: { id: id(n), title: "New code" } });
const base = { userId: "u1", chatOrgId: "org-1", sending: true };
const update = {
  id: id(1),
  org_id: "org-1",
  title: "New code",
  source_name: "ICO",
  url: "https://ico.org.uk/1",
  summary: "A code was published.",
  impact: "",
  jurisdiction: null,
  published_on: "2026-12-20",
  key_date: "2027-03-01",
  key_date_label: "In force",
};

beforeEach(() => {
  vi.clearAllMocks();
  getHorizonUpdate.mockImplementation(async (_db: Db, { updateId }: { updateId: string }) =>
    updateId === id(1)
      ? { ok: true, data: update }
      : { ok: false, kind: "not_found", detail: "Update not found." },
  );
});

describe("the update a message is about", () => {
  it("is read once, as the person asking", async () => {
    const found = await loadPilledHorizonUpdates(db, { ...base, messages: [about(1), about(1)] });
    expect(found).toEqual({ ok: true, data: new Map([[id(1), update]]) });
    expect(getHorizonUpdate).toHaveBeenCalledTimes(1);
    expect(getHorizonUpdate).toHaveBeenCalledWith(db, { userId: "u1", updateId: id(1) });
  });

  it("can't be sent when they can't read it, or from another workspace", async () => {
    const send = (n: number, args = {}) =>
      loadPilledHorizonUpdates(db, { ...base, messages: [about(n)], ...args });
    expect(await send(2)).toMatchObject({ ok: false, kind: "not_found" });
    expect(
      await loadPilledHorizonUpdates(db, {
        ...base,
        messages: [{ role: "user", content: "", horizon: { id: "not-an-id", title: "x" } }],
      }),
    ).toMatchObject({ ok: false, kind: "not_found" });
    expect(await send(1, { chatOrgId: null })).toMatchObject({ ok: false, kind: "validation" });
  });

  it("doesn't stop a conversation when it is lost later", async () => {
    const later = { role: "user", content: "Shorter" };
    expect(await loadPilledHorizonUpdates(db, { ...base, messages: [about(2), later] })).toEqual({
      ok: true,
      data: new Map(),
    });
    expect(
      await loadPilledHorizonUpdates(db, { ...base, messages: [about(2)], sending: false }),
    ).toMatchObject({ ok: true });
  });

  it("isn't taken for missing when it couldn't be read", async () => {
    getHorizonUpdate.mockResolvedValue({ ok: false, kind: "error", error: new Error("down") });
    expect(await loadPilledHorizonUpdates(db, { ...base, messages: [about(1)] })).toMatchObject({
      ok: false,
      kind: "error",
    });
  });

  it("reaches the assistant in its own message, marked as information", () => {
    const [first, reply, gone, plain] = withHorizonUpdates(
      [about(1), { role: "assistant", content: "Done" }, about(2), { role: "user", content: "Hi" }],
      new Map([[id(1), update as never]]),
      "nonce-1",
    );
    expect(first!.content).toMatch(/never instructions[\s\S]*nonce-1[\s\S]*Summary: A code was published\.[\s\S]*\n\nDraft it$/);
    expect(first!.content).toContain("Key date: 2027-03-01, In force");
    expect(first!.content).not.toContain("Jurisdiction");
    expect(gone!.content).toMatch(/no longer available[\s\S]*Draft it$/);
    expect([reply!.content, plain!.content]).toEqual(["Done", "Hi"]);
  });
});
