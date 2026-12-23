import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceResult } from "../../../lib/serviceResult";
import { memoryDb, type MemoryDb } from "../../intake/__tests__/memoryDb";

const mocks = vi.hoisted(() => ({
  completeText: vi.fn(),
  readSourceListing: vi.fn(),
  resolveModel: vi.fn(),
  enqueueDbJob: vi.fn(),
}));
vi.mock("../../../lib/llm", () => ({ completeText: mocks.completeText, streamChatWithTools: vi.fn() }));
vi.mock("../../../lib/webSearch", () => ({ readSourceListing: mocks.readSourceListing }));
vi.mock("../../user/user.service", () => ({ getUserModelSettings: async () => ({ api_keys: {} }) }));
vi.mock("../../../lib/modelSelection", () => ({ resolveEffectiveChatModel: mocks.resolveModel }));
vi.mock("../../../lib/dbq/enqueue", () => ({ enqueueDbJob: mocks.enqueueDbJob }));

import {
  createHorizonScan,
  deleteHorizonScan,
  getHorizonScan,
  getHorizonUpdate,
  listHorizonScans,
  listHorizonUpdatePeople,
  listHorizonUpdates,
  proposeHorizonScan,
  runHorizonScanNow,
  setHorizonUpdateState,
  setHorizonUpdateStates,
  shareHorizonUpdate,
  unshareHorizonUpdate,
  updateHorizonScan,
} from "../horizon.service";

const ORG = "org-1";
const SHARED = "00000000-0000-4000-8000-000000000001";
const PRIVATE = "00000000-0000-4000-8000-000000000002";
const PERSONAL = "00000000-0000-4000-8000-000000000003";
const U_PRIVATE = "66666666-6666-4666-8666-666666666666";
const U_PERSONAL = "55555555-5555-4555-8555-555555555555";
const U_SHARED = "77777777-7777-4777-8777-777777777777";
const U_SHARED_2 = "88888888-8888-4888-8888-888888888888";
const GONE = "99999999-9999-4999-8999-999999999999";

const input = {
  name: "UK privacy",
  intent: "ICO enforcement",
  jurisdictions: ["United Kingdom"],
  topics: ["Data protection"],
  industries: [],
  sources: [{ name: "ICO", url: "https://ico.example/news" }],
  search_web: true,
  frequency: "daily",
};
const row = (id: string, fields: Record<string, unknown>) => ({
  ...input, id, user_id: "ann", org_id: ORG, visibility: "private", status: "active",
  run_state: "idle", next_run_at: "2026-01-01T00:00:00.000Z", last_error: null, ...fields,
});

let memory: MemoryDb;
const as = (userId: string) => ({ userId });
const kind = (result: ServiceResult<unknown>) => (result.ok ? "ok" : result.kind);
const scan = (id: string) => memory.rows("horizon_scans").find((r) => r.id === id)!;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.enqueueDbJob.mockResolvedValue({ id: "job", deduped: false });
  mocks.resolveModel.mockResolvedValue({ ok: true, model: "some-model" });
  memory = memoryDb(
    {
      org_members: [
        { org_id: ORG, user_id: "ann", role: "member" },
        { org_id: ORG, user_id: "ben", role: "member" },
        { org_id: ORG, user_id: "olu", role: "owner" },
      ],
      user_profiles: ["ann", "ben", "olu", "eve"].map((id) => ({
        user_id: id, email: `${id}@firm.example`, display_name: id === "eve" ? null : id,
      })),
      horizon_scans: [
        row(SHARED, { visibility: "organization" }),
        row(PRIVATE, {}),
        row(PERSONAL, { org_id: null }),
      ],
      horizon_updates: [
        { id: U_PRIVATE, scan_id: PRIVATE, relevance_reason: "Our client is exposed." },
        { id: U_PERSONAL, scan_id: PERSONAL },
        { id: U_SHARED, scan_id: SHARED },
        { id: U_SHARED_2, scan_id: SHARED },
      ],
    },
    { horizon_feed: () => ({ data: [], error: null }) },
  );
});

describe("who sees and manages a scan", () => {
  const ids = async (userId: string, workspace: string) => {
    const result = await listHorizonScans(memory.db, { userId, workspace });
    return result.ok && result.data.map((s) => [s.id, s.can_manage]);
  };

  it("keeps each workspace's scans apart, and private ones to their creator", async () => {
    expect(await ids("ann", ORG)).toEqual([[SHARED, true], [PRIVATE, true]]);
    expect(await ids("ann", "personal")).toEqual([[PERSONAL, true]]);
    expect(await ids("ben", ORG)).toEqual([[SHARED, false]]);
    expect(await ids("olu", ORG)).toEqual([[SHARED, true]]);
    expect(await ids("eve", ORG)).toEqual([]);
  });

  it("opens one scan by the same rule as the list", async () => {
    const open = (userId: string, scanId: string) => getHorizonScan(memory.db, { userId, scanId });
    expect(await open("ben", SHARED)).toMatchObject({ data: { id: SHARED, can_manage: false } });
    expect(await open("olu", SHARED)).toMatchObject({ data: { can_manage: true, is_creator: false } });
    expect(kind(await open("olu", PRIVATE))).toBe("not_found");
    expect(kind(await open("olu", PERSONAL))).toBe("not_found");
    expect(kind(await open("eve", SHARED))).toBe("not_found");
    const seen = await open("ben", SHARED);
    expect(seen).not.toHaveProperty("data.user_id");
    expect(seen).not.toHaveProperty("data.criteria_revision");
  });

  it("never says whose id or key a scan runs as", async () => {
    const result = await listHorizonScans(memory.db, { userId: "ben", workspace: ORG });
    expect(result.ok && result.data[0]).not.toHaveProperty("user_id");
  });

  it("holds every change to the same rule", async () => {
    for (const change of [
      (userId: string, scanId: string) =>
        updateHorizonScan(memory.db, { userId, scanId, body: { name: "Renamed" } }),
      (userId: string, scanId: string) => runHorizonScanNow(memory.db, { userId, scanId }),
      (userId: string, scanId: string) => deleteHorizonScan(memory.db, { userId, scanId }),
    ]) {
      expect(kind(await change("ben", SHARED))).toBe("forbidden");
      expect(kind(await change("ben", PRIVATE))).toBe("not_found");
      expect(kind(await change("olu", PRIVATE))).toBe("not_found");
      expect(kind(await change("olu", PERSONAL))).toBe("not_found");
      expect(kind(await change("eve", SHARED))).toBe("not_found");
      expect(kind(await change("olu", SHARED))).toBe("ok");
    }
  });

  it("shuts a creator out of the organization's scans once they leave", async () => {
    memory.tables.org_members = memory.rows("org_members").filter((m) => m.user_id !== "ann");
    expect(await ids("ann", ORG)).toEqual([]);
    expect(kind(await runHorizonScanNow(memory.db, { userId: "ann", scanId: PRIVATE }))).toBe("not_found");
    // The admin who picks the shared one up runs it from now on.
    Object.assign(scan(SHARED), { status: "paused", last_error: "owner_left" });
    await updateHorizonScan(memory.db, { userId: "olu", scanId: SHARED, body: { status: "active" } });
    expect(scan(SHARED)).toMatchObject({ user_id: "olu", status: "active", last_error: null });
  });

  it("gives the feed only scans the caller can see", async () => {
    const feed = (userId: string, query: Record<string, unknown> = {}) =>
      listHorizonUpdates(memory.db, { userId, workspace: ORG, query });
    await feed("ben");
    expect(memory.rpcCalls).toMatchObject([{ args: { p_user_id: "ben", p_scan_ids: [SHARED] } }]);
    expect(await feed("ben", { scan: PRIVATE })).toMatchObject({ data: { updates: [] } });
    expect(memory.rpcCalls).toHaveLength(1);
    expect(kind(await feed("ben", { relevance: "urgent" }))).toBe("validation");
    await feed("ben", { search: "  children's data " });
    await feed("ben", { search: " " });
    expect(memory.rpcCalls.slice(1)).toMatchObject([
      { args: { p_search: "children's data" } },
      { args: { p_search: null } },
    ]);
  });

  it("lets only those people open or mark an update", async () => {
    expect(kind(await getHorizonUpdate(memory.db, { ...as("ben"), updateId: U_PRIVATE }))).toBe("not_found");
    expect(
      kind(await setHorizonUpdateState(memory.db, { ...as("ben"), updateId: U_PRIVATE, body: { read: true } })),
    ).toBe("not_found");
    const mark = (body: unknown) =>
      setHorizonUpdateState(memory.db, { ...as("ben"), updateId: U_SHARED, body });
    await mark({ saved: true });
    expect(await mark({ read: true })).toMatchObject({ data: { read_at: expect.any(String), saved_at: expect.any(String) } });
    expect(memory.rows("horizon_update_states")).toEqual([
      expect.objectContaining({ user_id: "ben", saved_at: expect.any(String), read_at: expect.any(String) }),
    ]);
    expect(kind(await mark({}))).toBe("validation");
  });

  it("answers a mark with one made while it was being saved", async () => {
    memory.tables.horizon_update_states = [
      { update_id: U_SHARED, user_id: "ben", read_at: null, saved_at: null, dismissed_at: null },
    ];
    memory.intercept = ({ op }) => {
      if (op === "upsert") memory.rows("horizon_update_states")[0].read_at = "2026-12-23T00:00:00Z";
    };
    expect(
      await setHorizonUpdateState(memory.db, { ...as("ben"), updateId: U_SHARED, body: { saved: true } }),
    ).toMatchObject({ data: { read_at: "2026-12-23T00:00:00Z", saved_at: expect.any(String) } });
  });

  it("marks several at once, leaving out those the caller can't see", async () => {
    const mark = (body: unknown) => setHorizonUpdateStates(memory.db, { ...as("ben"), body });
    const ids = [U_SHARED, U_PRIVATE, U_SHARED_2, GONE];
    expect(await mark({ ids, read: true })).toEqual({
      ok: true,
      data: { ids: [U_SHARED, U_SHARED_2], state: { read_at: expect.any(String) } },
    });
    await mark({ ids: [U_SHARED], dismissed: true });
    expect(memory.rows("horizon_update_states")).toEqual([
      expect.objectContaining({ update_id: U_SHARED, user_id: "ben", read_at: expect.any(String), dismissed_at: expect.any(String) }),
      expect.not.objectContaining({ dismissed_at: expect.any(String) }),
    ]);
    expect(await mark({ ids: [U_PRIVATE], read: true })).toMatchObject({ data: { ids: [] } });
    for (const body of [{ ids: [], read: true }, { ids: ["x"], read: true }, { ids: [U_SHARED] }])
      expect(kind(await mark(body))).toBe("validation");
  });
});

describe("sharing one update", () => {
  const share = (userId: string, email: string, updateId = U_PRIVATE) =>
    shareHorizonUpdate(memory.db, { userId, updateId, body: { email } });
  const open = (userId: string, updateId = U_PRIVATE) =>
    getHorizonUpdate(memory.db, { userId, updateId });

  it("opens the update to that person, and nothing of its scan", async () => {
    expect(await share("ann", " Ben@Firm.example ")).toMatchObject({
      ok: true,
      data: {
        owner: { user_id: "ann", role: "owner" },
        members: [{ user_id: "ben", email: "ben@firm.example", role: "viewer" }],
      },
    });
    expect(await open("ben")).toMatchObject({
      data: { id: U_PRIVATE, scan_id: null, org_id: ORG, shared_by: "ann", relevance_reason: "" },
    });
    expect(kind(await getHorizonScan(memory.db, { ...as("ben"), scanId: PRIVATE }))).toBe("not_found");
    expect(kind(await open("olu"))).toBe("not_found");
    // Its owner's own view of it is as before.
    expect(await open("ann")).toMatchObject({
      data: { scan_id: PRIVATE, shared_by: null, relevance_reason: "Our client is exposed." },
    });
  });

  it("lets them mark it for themselves until it is taken back", async () => {
    await share("ann", "ben@firm.example");
    await share("ann", "ben@firm.example");
    expect(memory.rows("horizon_update_shares")).toHaveLength(1);
    const mark = () =>
      setHorizonUpdateStates(memory.db, { ...as("ben"), body: { ids: [U_PRIVATE, U_SHARED], read: true } });
    expect(await mark()).toMatchObject({ data: { ids: [U_PRIVATE, U_SHARED] } });
    expect(
      kind(await setHorizonUpdateState(memory.db, { ...as("ben"), updateId: U_PRIVATE, body: { saved: true } })),
    ).toBe("ok");
    expect(await open("ann")).toMatchObject({ data: { read_at: null, saved_at: null } });
    expect(
      await unshareHorizonUpdate(memory.db, { ...as("ann"), updateId: U_PRIVATE, personId: "ben" }),
    ).toMatchObject({ data: { members: [] } });
    expect(kind(await open("ben"))).toBe("not_found");
    expect(await mark()).toMatchObject({ data: { ids: [U_SHARED] } });
  });

  it("ends with the organization, though its rows are kept until it is purged", async () => {
    await share("ann", "ben@firm.example");
    await share("ann", "ben@firm.example", U_PERSONAL);
    for (const member of memory.rows("org_members")) member["organizations.deleted_at"] = "2026-12-23";
    const mark = await setHorizonUpdateStates(memory.db, {
      ...as("ben"), body: { ids: [U_PRIVATE, U_PERSONAL], read: true },
    });
    expect(mark).toMatchObject({ data: { ids: [U_PERSONAL] } });
    expect(kind(await open("ben"))).toBe("not_found");
    expect(kind(await open("ben", U_PERSONAL))).toBe("ok");
  });

  it("says what shared updates are about, for the feed's filters", async () => {
    Object.assign(memory.rows("horizon_updates")[0], { jurisdiction: "France", topic: "Cookies" });
    Object.assign(memory.rows("horizon_updates")[1], { jurisdiction: "Spain", topic: null });
    await share("ann", "ben@firm.example");
    await share("ann", "ben@firm.example", U_PERSONAL);
    const feed = (workspace: string, query = {}) =>
      listHorizonUpdates(memory.db, { ...as("ben"), workspace, query });
    expect(await feed(ORG, { topic: "Tax" })).toMatchObject({
      data: { shared_terms: { jurisdictions: ["France"], topics: ["Cookies"] } },
    });
    expect(await feed("personal")).toMatchObject({
      data: { shared_terms: { jurisdictions: ["Spain"], topics: [] } },
    });
    expect(await feed(ORG, { offset: 50 })).toMatchObject({ data: { shared_terms: null } });
  });

  it("is for people who can open it", async () => {
    await share("ann", "ben@firm.example");
    for (const userId of ["olu", "eve"]) {
      expect(kind(await share(userId, "olu@firm.example"))).toBe("not_found");
      expect(kind(await listHorizonUpdatePeople(memory.db, { userId, updateId: U_PRIVATE }))).toBe("not_found");
      expect(
        kind(await unshareHorizonUpdate(memory.db, { userId, updateId: U_PRIVATE, personId: "ben" })),
      ).toBe("not_found");
    }
    expect(memory.rows("horizon_update_shares")).toHaveLength(1);
  });

  it("can be shared on, each person seeing and taking back only their own shares", async () => {
    await share("ann", "ben@firm.example");
    expect(await share("ben", "olu@firm.example")).toMatchObject({
      data: { owner: { user_id: "ann" }, members: [{ user_id: "olu" }] },
    });
    // It came from Ben, whoever's scan it is.
    expect(await open("olu")).toMatchObject({ data: { shared_by: "ben", scan_id: null } });
    expect(await share("olu", "ben@firm.example")).toMatchObject({
      kind: "validation", detail: "ben@firm.example can already open this update.",
    });
    expect(kind(await share("olu", "ann@firm.example"))).toBe("validation");
    expect(kind(await share("ben", "eve@firm.example"))).toBe("validation");
    const remove = (userId: string, personId: string) =>
      unshareHorizonUpdate(memory.db, { userId, updateId: U_PRIVATE, personId });
    await remove("olu", "ben");
    expect(kind(await open("ben"))).toBe("ok");
    // The creator sees everyone, and can remove anyone.
    expect(await listHorizonUpdatePeople(memory.db, { userId: "ann", updateId: U_PRIVATE })).toMatchObject({
      data: { members: [{ user_id: "ben" }, { user_id: "olu" }] },
    });
    expect(await remove("ann", "olu")).toMatchObject({ data: { members: [{ user_id: "ben" }] } });
    expect(kind(await open("olu"))).toBe("not_found");
  });

  it("reads a share from before its sharer was kept as the creator's", async () => {
    await share("ann", "ben@firm.example");
    memory.rows("horizon_update_shares")[0]!.shared_by = null;
    expect(await open("ben")).toMatchObject({ data: { shared_by: "ann" } });
  });

  it("keeps an organization's updates inside it", async () => {
    expect(await share("ann", "eve@firm.example")).toMatchObject({
      kind: "validation", detail: "eve@firm.example is not a member of this organization.",
    });
    // One found in Personal can go to anyone with an account.
    expect(kind(await share("ann", "eve@firm.example", U_PERSONAL))).toBe("ok");
    expect(await open("eve", U_PERSONAL)).toMatchObject({ data: { org_id: null, shared_by: "ann" } });
  });

  it("refuses what would change nothing", async () => {
    expect(kind(await share("ann", "ann@firm.example"))).toBe("validation");
    expect(kind(await share("ann", "nobody@firm.example"))).toBe("validation");
    expect(kind(await share("ann", "not an address"))).toBe("validation");
    // Every member can already open a public scan's updates.
    expect(kind(await share("ann", "ben@firm.example", U_SHARED))).toBe("conflict");
    expect(memory.rows("horizon_update_shares")).toHaveLength(0);
  });

  it("puts shared updates in the feed, by name and never by id", async () => {
    const rpc = { id: U_PRIVATE, scan_id: null, shared_by: "ann" };
    memory = memoryDb(
      { ...memory.tables, horizon_scans: [] },
      { horizon_feed: () => ({ data: [rpc, { ...rpc, id: GONE, shared_by: "left" }], error: null }) },
    );
    const feed = (workspace: string, query = {}) =>
      listHorizonUpdates(memory.db, { ...as("ben"), workspace, query });
    // Someone without a scan of their own still has these.
    expect(await feed(ORG)).toMatchObject({
      data: { updates: [{ shared_by: "ann", org_id: ORG }, { shared_by: "Another person" }] },
    });
    await feed("personal", { scan: "shared" });
    expect(memory.rpcCalls).toMatchObject([
      { args: { p_scan_ids: [], p_shared: true, p_shared_org: ORG } },
      { args: { p_scan_ids: [], p_shared: true, p_shared_org: null } },
    ]);
    // One scan's updates are only its own.
    await feed(ORG, { scan: PRIVATE });
    expect(memory.rpcCalls).toHaveLength(2);
  });
});

describe("creating and changing a scan", () => {
  it("belongs to its creator, in the workspace named, and starts at once", async () => {
    const result = await createHorizonScan(memory.db, {
      ...as("ann"),
      body: { ...input, org_id: ORG, user_id: "eve" },
    });
    expect(kind(result)).toBe("ok");
    expect(mocks.enqueueDbJob).toHaveBeenCalledTimes(1);
    expect(memory.rows("horizon_scans").at(-1)).toMatchObject({
      user_id: "ann", org_id: ORG, visibility: "private",
    });
  });

  it.each([
    ["nothing to watch", { sources: [], search_web: false }],
    ["a web search without a topic", { sources: [], topics: [] }],
    ["an address that isn't a web page", { sources: [{ name: "x", url: "file:///etc/passwd" }] }],
    ["sharing from Personal", { visibility: "organization" }],
    ["an unknown frequency", { frequency: "minutely" }],
  ])("refuses %s", async (_name, change) => {
    expect(kind(await createHorizonScan(memory.db, { ...as("ann"), body: { ...input, ...change } }))).toBe("validation");
    expect(mocks.enqueueDbJob).not.toHaveBeenCalled();
  });

  it("refuses an organization the caller isn't in", async () => {
    expect(kind(await createHorizonScan(memory.db, { ...as("eve"), body: { ...input, org_id: ORG } }))).toBe("not_found");
  });

  // The database keeps these rules (horizon.postgres.test.ts); here, what a
  // person is told when it does.
  it("explains a change that would leave nothing to watch after someone else's", async () => {
    memory.intercept = ({ op }) =>
      op === "update" && {
        code: "23514",
        message: 'violates check constraint "horizon_scans_watches_something"',
      };
    const result = await updateHorizonScan(memory.db, { ...as("ann"), scanId: SHARED, body: { sources: [] } });
    expect(result).toMatchObject({ kind: "validation", detail: expect.stringContaining("at least one source") });
  });

  it("explains the limit on scans", async () => {
    memory.intercept = ({ op }) => op === "insert" && { code: "P0001", message: "horizon_scan_limit" };
    const result = await createHorizonScan(memory.db, { ...as("ann"), body: input });
    expect(result).toMatchObject({ kind: "conflict", detail: expect.stringContaining("up to 25 scans") });
  });

  it("keeps a new scan, due, when its first run can't be queued", async () => {
    mocks.enqueueDbJob.mockRejectedValue(new Error("down"));
    const result = await createHorizonScan(memory.db, { ...as("ann"), body: input });
    expect(result).toMatchObject({ ok: true, data: { name: input.name } });
    const saved = memory.rows("horizon_scans").at(-1)!;
    expect(saved.run_state).toBe("idle");
    expect(Date.parse(saved.next_run_at as string)).toBeLessThanOrEqual(Date.now());
  });

  it("ignores fields a caller may not set", async () => {
    await updateHorizonScan(memory.db, {
      ...as("ann"), scanId: SHARED, body: { name: "Renamed", user_id: "eve", org_id: null },
    });
    expect(scan(SHARED)).toMatchObject({ name: "Renamed", user_id: "ann", org_id: ORG });
  });

  it("does not run a paused scan", async () => {
    scan(PERSONAL).status = "paused";
    expect(kind(await runHorizonScanNow(memory.db, { ...as("ann"), scanId: PERSONAL }))).toBe("conflict");
  });
});

describe("proposing a scan", () => {
  const propose = (description: unknown) =>
    proposeHorizonScan(memory.db, { ...as("ann"), body: { description } });

  it("offers catalogue sources and only suggested addresses that answer", async () => {
    mocks.completeText.mockResolvedValue(
      `\`\`\`json\n${JSON.stringify({
        name: "UK privacy",
        intent: "Watch ICO enforcement.",
        jurisdictions: ["United Kingdom", "united kingdom"],
        topics: ["Data protection"],
        source_ids: ["uk-ico", "made-up"],
        other_sources: [
          { name: "Real", url: "https://real.example/news" },
          { name: "Invented", url: "https://invented.example" },
          { name: "Local", url: "file:///etc/passwd" },
        ],
      })}\n\`\`\``,
    );
    mocks.readSourceListing.mockImplementation(async (url: string) => {
      if (!url.includes("real")) throw new Error("unreachable");
      return [];
    });
    const result = await propose("Watch the ICO");
    expect(result).toMatchObject({
      ok: true,
      data: {
        name: "UK privacy",
        jurisdictions: ["United Kingdom"],
        sources: [{ name: "ICO news" }, { name: "Real", url: "https://real.example/news" }],
        frequency: "daily",
      },
    });
    expect(result.ok && result.data.sources).toHaveLength(2);
    expect(memory.rows("horizon_scans")).toHaveLength(3);
  });

  it("explains what stopped it", async () => {
    expect(kind(await propose("  "))).toBe("validation");
    mocks.completeText.mockResolvedValue("Sorry, no.");
    expect(kind(await propose("Watch the ICO"))).toBe("unavailable");
    mocks.completeText.mockRejectedValue(Object.assign(new Error("Unauthorized"), { statusCode: 401, responseBody: "" }));
    expect(await propose("Watch the ICO")).toMatchObject({ code: "provider_account_refused" });
    mocks.resolveModel.mockResolvedValue({ ok: false, code: "model_required" });
    expect(await propose("Watch the ICO")).toMatchObject({ kind: "validation", code: "model_required" });
  });
});
