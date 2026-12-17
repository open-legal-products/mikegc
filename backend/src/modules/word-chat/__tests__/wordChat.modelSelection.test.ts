// Changing a Word chat's model loads the saved keys only to check the
// choice. Like the same change on a web chat or a tabular review chat, that
// must not count as using them: it would keep keys nobody runs work on from
// ever going idle (lib/providerCredentials/store.ts).

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";

const mocks = vi.hoisted(() => ({
  getUserModelSettings: vi.fn(),
  persistLastSelectedChatModel: vi.fn(),
  resolveEffectiveChatModel: vi.fn(),
}));
vi.mock("../../user/user.service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../user/user.service")>()),
  getUserModelSettings: mocks.getUserModelSettings,
  persistLastSelectedChatModel: mocks.persistLastSelectedChatModel,
}));
vi.mock("../../../lib/modelSelection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/modelSelection")>()),
  resolveEffectiveChatModel: mocks.resolveEffectiveChatModel,
}));
vi.mock("../../../lib/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/access")>()),
  creatorCanReachWorkspace: async () => true,
}));

import { updateWordChatModel } from "../wordChat.service";

const ORG = "00000000-0000-4000-8000-000000000001";
const CHAT = "22222222-2222-4222-8222-222222222222";

/** Answers each table's reads with one row and records its updates. */
function makeDb(rows: Record<string, unknown>) {
  const updates: Array<{ table: string; payload: unknown }> = [];
  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) q[m] = () => q;
    q.update = (payload: unknown) => {
      updates.push({ table, payload });
      return q;
    };
    q.maybeSingle = async () => ({ data: rows[table] ?? null, error: null });
    q.then = (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: null, error: null }).then(resolve);
    return q;
  };
  return { db: { from } as unknown as Db, updates };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUserModelSettings.mockResolvedValue({
    last_selected_chat_model: null,
    api_keys: { claude: "sk-org" },
  });
  mocks.resolveEffectiveChatModel.mockResolvedValue({ ok: true, model: "claude-sonnet-5-5" });
  mocks.persistLastSelectedChatModel.mockResolvedValue(null);
});

describe("changing a Word chat's model", () => {
  it("saves the choice without counting it as using the saved keys", async () => {
    const { db, updates } = makeDb({
      word_documents: { id: "doc-row" },
      word_chats: { id: CHAT, org_id: ORG, model: null },
    });
    const result = await updateWordChatModel(db, {
      userId: "user-1",
      clientDocumentId: "client-doc",
      chatId: CHAT,
      requestedModel: "claude-sonnet-5-5",
    });
    expect(result).toEqual({ ok: true, model: "claude-sonnet-5-5" });
    expect(updates).toMatchObject([
      { table: "word_chats", payload: { model: "claude-sonnet-5-5" } },
    ]);
    expect(mocks.getUserModelSettings.mock.calls).toEqual([
      ["user-1", db, { orgId: ORG, recordUse: false }],
    ]);
  });
});
