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
  getHorizonUpdate,
  listHorizonScans,
  listHorizonUpdates,
  proposeHorizonScan,
  runHorizonScanNow,
  setHorizonUpdateState,
  updateHorizonScan,
} from "../horizon.service";

const ORG = "org-1";
const SHARED = "00000000-0000-4000-8000-000000000001";
const PRIVATE = "00000000-0000-4000-8000-000000000002";
const PERSONAL = "00000000-0000-4000-8000-000000000003";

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
      horizon_scans: [
        row(SHARED, { visibility: "organization" }),
        row(PRIVATE, {}),
        row(PERSONAL, { org_id: null }),
      ],
      horizon_updates: [{ id: "u-private", scan_id: PRIVATE }, { id: "u-shared", scan_id: SHARED }],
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
    expect(await feed("eve")).toMatchObject({ data: { updates: [] } });
    expect(memory.rpcCalls).toHaveLength(1);
    expect(kind(await feed("ben", { relevance: "urgent" }))).toBe("validation");
  });

  it("lets only those people open or mark an update", async () => {
    expect(kind(await getHorizonUpdate(memory.db, { ...as("ben"), updateId: "u-private" }))).toBe("not_found");
    expect(
      kind(await setHorizonUpdateState(memory.db, { ...as("ben"), updateId: "u-private", body: { read: true } })),
    ).toBe("not_found");
    const mark = (body: unknown) =>
      setHorizonUpdateState(memory.db, { ...as("ben"), updateId: "u-shared", body });
    await mark({ saved: true });
    await mark({ read: true });
    expect(memory.rows("horizon_update_states")).toEqual([
      expect.objectContaining({ user_id: "ben", saved_at: expect.any(String), read_at: expect.any(String) }),
    ]);
    expect(kind(await mark({}))).toBe("validation");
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

  it("judges pages again only when what the scan watches for changes", async () => {
    memory.tables.horizon_seen_pages = [{ scan_id: SHARED, url_key: "k" }];
    const change = (body: unknown) => updateHorizonScan(memory.db, { ...as("ann"), scanId: SHARED, body });
    await change({ name: "Renamed", topics: input.topics });
    expect(memory.rows("horizon_seen_pages")).toHaveLength(1);
    await change({ topics: ["Cookies"] });
    expect(memory.rows("horizon_seen_pages")).toHaveLength(0);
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
