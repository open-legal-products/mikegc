import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { AppError } from "./appError";
import { strictReads } from "./strictReads";
import type { Db } from "./supabase";

/** A real client whose every request gets the same PostgREST answer. */
function clientAnswering(status: number, body: unknown): Db {
  return createClient("http://database.test", "service-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
    },
  });
}

const timeout = { code: "57014", message: "canceling statement due to statement timeout" };

describe("strictReads", () => {
  it("leaves the plain client resolving with the error, as the access helpers expect", async () => {
    const db = clientAnswering(500, timeout);
    const read = await db.from("skills").select("id").eq("id", "s").maybeSingle();
    expect(read.data).toBeNull();
    expect(read.error).toMatchObject({ code: "57014" });
  });

  it("throws when a table read fails, keeping the database error as the cause", async () => {
    const db = strictReads(clientAnswering(500, timeout));
    const read = db.from("skills").select("id").eq("id", "s").maybeSingle();
    await expect(read).rejects.toBeInstanceOf(AppError);
    await expect(read).rejects.toMatchObject({
      message: "access_lookup_failed",
      cause: expect.objectContaining({ code: "57014" }),
    });
  });

  it("throws when a function call fails", async () => {
    const db = strictReads(clientAnswering(500, timeout));
    await expect(
      db.rpc("intake_document_editable", { p_org: "o", p_actor: "a", p_document: "d" }),
    ).rejects.toMatchObject({ cause: expect.objectContaining({ code: "57014" }) });
  });

  it("passes answered reads through unchanged, including a row that is not there", async () => {
    const found = strictReads(clientAnswering(200, [{ id: "s" }]));
    await expect(
      found.from("skills").select("id").eq("id", "s").maybeSingle(),
    ).resolves.toMatchObject({ data: { id: "s" }, error: null });
    const none = strictReads(clientAnswering(200, []));
    await expect(
      none.from("skills").select("id").eq("id", "s").maybeSingle(),
    ).resolves.toMatchObject({ data: null, error: null });
    const verdict = strictReads(clientAnswering(200, false));
    await expect(verdict.rpc("intake_document_editable", {})).resolves.toMatchObject({
      data: false,
      error: null,
    });
  });
});
