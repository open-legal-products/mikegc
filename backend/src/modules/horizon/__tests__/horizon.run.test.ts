import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DbJob } from "../../../lib/dbq/types";
import { memoryDb, type MemoryDb } from "../../intake/__tests__/memoryDb";

const mocks = vi.hoisted(() => ({
  completeText: vi.fn(),
  streamChatWithTools: vi.fn(),
  readSourceListing: vi.fn(),
  readWebPage: vi.fn(),
  searchWeb: vi.fn(),
  settings: vi.fn(),
  resolveModel: vi.fn(),
  enqueueDbJob: vi.fn(),
  reportError: vi.fn(),
}));
vi.mock("../../../lib/llm", () => ({
  completeText: mocks.completeText,
  streamChatWithTools: mocks.streamChatWithTools,
}));
vi.mock("../../../lib/webSearch", async (original) => ({
  ...(await original<object>()),
  readSourceListing: mocks.readSourceListing,
  readWebPage: mocks.readWebPage,
  searchWeb: mocks.searchWeb,
}));
vi.mock("../../user/user.service", () => ({ getUserModelSettings: mocks.settings }));
vi.mock("../../../lib/modelSelection", () => ({ resolveEffectiveChatModel: mocks.resolveModel }));
vi.mock("../../../lib/dbq/enqueue", () => ({ enqueueDbJob: mocks.enqueueDbJob }));
vi.mock("../../../lib/observability/sentry", async (original) => ({
  ...(await original<object>()),
  reportError: mocks.reportError,
}));

import {
  handleHorizonScan,
  markHorizonScanFailed,
  queueDueHorizonScans,
  queueHorizonRun,
} from "../horizon.jobs";
import type { ScanRow } from "../horizon.shared";

const SCAN = "00000000-0000-4000-8000-000000000001";
const OWNER = "00000000-0000-4000-8000-000000000002";
const ORG = "00000000-0000-4000-8000-000000000003";
const job = { payload: { scan_id: SCAN } } as unknown as DbJob;
const source = { name: "ICO news", url: "https://ico.example/news" };

const scanRow = (fields: Record<string, unknown> = {}) => ({
  id: SCAN,
  user_id: OWNER,
  org_id: null,
  visibility: "private",
  name: "UK privacy",
  intent: "Watch ICO enforcement for our client Zephyr Holdings",
  jurisdictions: ["United Kingdom"],
  topics: ["Data protection"],
  industries: [],
  sources: [source],
  search_web: false,
  frequency: "daily",
  status: "active",
  run_state: "queued",
  next_run_at: "2026-01-01T00:00:00.000Z",
  last_error: null,
  last_run: null,
  updated_at: new Date().toISOString(),
  criteria_revision: 1,
  ...fields,
});
const listed = (n: number, fields: Record<string, unknown> = {}) => ({
  url: `https://ico.example/news/${n}`,
  title: `Item ${n}`,
  excerpt: null,
  publishedOn: new Date().toISOString().slice(0, 10),
  ...fields,
});
const isTriage = (args: { systemPrompt: string }) => args.systemPrompt.startsWith("You triage");
const relevant = JSON.stringify({
  relevant: true, title: "A fine", summary: "The ICO fined a firm.", relevance: "high", kind: "enforcement",
});

let memory: MemoryDb;
const scan = () => memory.rows("horizon_scans")[0];
const seed = (fields: Record<string, unknown> = {}, more: Record<string, Record<string, unknown>[]> = {}) => {
  memory = memoryDb({ horizon_scans: [scanRow(fields)], ...more });
};
/** A model that keeps the numbered pages and answers each page as given. */
const model = (keep: number[], assess: (user: string) => string = () => relevant) =>
  mocks.completeText.mockImplementation(async (args: { systemPrompt: string; user: string }) =>
    isTriage(args) ? JSON.stringify({ keep }) : assess(args.user),
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.settings.mockResolvedValue({
    api_keys: { tavily: "key" },
    tabular_model: "m",
    web_search: { enabled: true, claude: "tavily", openai: "tavily", other: "tavily" },
  });
  mocks.resolveModel.mockResolvedValue({ ok: true, model: "some-model" });
  mocks.readWebPage.mockResolvedValue({ url: "", title: null, text: "The page text." });
  mocks.enqueueDbJob.mockResolvedValue({ id: "job", deduped: false });
  seed();
});

describe("a horizon scan's run", () => {
  it("saves what the chosen pages say, under their own addresses, and does not judge them twice", async () => {
    mocks.readSourceListing.mockResolvedValue([listed(1), listed(2), listed(3)]);
    model([2, 2], () => JSON.stringify({ ...JSON.parse(relevant), url: "https://evil.example" }));

    await handleHorizonScan(memory.db, job);

    expect(memory.rows("horizon_updates")).toEqual([
      expect.objectContaining({
        scan_id: SCAN, url: "https://ico.example/news/2", source_name: "ICO news", basis: "page", title: "A fine",
      }),
    ]);
    expect(scan()).toMatchObject({
      run_state: "idle",
      last_error: null,
      last_run: { checked: 3, added: 1, failed_sources: [], web_search: "off" },
    });

    mocks.completeText.mockClear();
    await handleHorizonScan(memory.db, job);
    expect(mocks.completeText).not.toHaveBeenCalled();
    expect(scan().last_run).toMatchObject({ checked: 0, added: 0 });
  });

  it("searches for topics and jurisdictions, never the scan's description", async () => {
    seed({ search_web: true, sources: [] });
    mocks.searchWeb.mockResolvedValue([{ url: "https://gov.example/a", title: "New rules", snippet: "Rules" }]);
    model([1]);

    await handleHorizonScan(memory.db, job);

    const queries = mocks.searchWeb.mock.calls.map(([query]) => query as string);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("United Kingdom Data protection");
    expect(queries.join()).not.toContain("Zephyr");
    expect(memory.rows("horizon_updates")[0]).toMatchObject({ source_name: "gov.example" });
    expect(scan().last_run).toMatchObject({ web_search: "completed" });
  });

  it("does not search when the person's settings have web search off", async () => {
    seed({ search_web: true });
    mocks.settings.mockResolvedValue({ api_keys: { tavily: "key" }, web_search: { enabled: false } });
    mocks.readSourceListing.mockResolvedValue([listed(1)]);
    model([]);

    await handleHorizonScan(memory.db, job);

    expect(mocks.searchWeb).not.toHaveBeenCalled();
    expect(mocks.streamChatWithTools).not.toHaveBeenCalled();
    expect(scan().last_run).toMatchObject({ web_search: "off", checked: 1 });
  });

  it("reports from the headline alone, and says so, when a page can't be read", async () => {
    mocks.readSourceListing.mockResolvedValue([listed(1, { excerpt: "Fined £2m" })]);
    mocks.readWebPage.mockRejectedValue(new Error("403"));
    model([1]);

    await handleHorizonScan(memory.db, job);

    expect(memory.rows("horizon_updates")[0]).toMatchObject({ basis: "excerpt" });
  });

  it("names a source it could not read, and fails only when nothing could be", async () => {
    seed({ sources: [source, { name: "Gazette", url: "https://gazette.example" }] });
    mocks.readSourceListing.mockImplementation(async (url: string) => {
      if (url.includes("gazette")) throw new Error("down");
      return [listed(1)];
    });
    model([]);
    await handleHorizonScan(memory.db, job);
    expect(scan()).toMatchObject({ last_error: null, last_run: { failed_sources: ["Gazette"] } });

    mocks.readSourceListing.mockRejectedValue(new Error("down"));
    await handleHorizonScan(memory.db, job);
    expect(scan()).toMatchObject({ last_error: "nothing_readable", run_state: "idle" });
  });

  it("drops old pages, whether the feed or the page itself gives the date", async () => {
    mocks.readSourceListing.mockResolvedValue([
      listed(1, { publishedOn: "2020-01-01" }),
      listed(2, { publishedOn: null }),
    ]);
    model([1], () => JSON.stringify({ ...JSON.parse(relevant), published_on: "2020-01-01" }));

    await handleHorizonScan(memory.db, job);

    expect(memory.rows("horizon_updates")).toEqual([]);
    expect(scan().last_run).toMatchObject({ checked: 1, added: 0 });
  });

  it("keeps what it saved when the provider fails, and retries the rest", async () => {
    mocks.readSourceListing.mockResolvedValue([listed(1), listed(2)]);
    let failed = false;
    const assess = (user: string) => {
      if (!user.includes("Item 2") || failed) return relevant;
      failed = true;
      throw new Error("socket hang up");
    };
    // Keeps every page it is shown, which on the retry is only what is left.
    mocks.completeText.mockImplementation(async (args: { systemPrompt: string; user: string }) =>
      isTriage(args)
        ? JSON.stringify({ keep: (args.user.match(/^\d+\. Item/gm) ?? []).map((_, n) => n + 1) })
        : assess(args.user),
    );

    await expect(handleHorizonScan(memory.db, job)).rejects.toThrow("socket hang up");
    const urls = () => memory.rows("horizon_updates").map((row) => row.url).sort();
    expect(urls()).not.toContain("https://ico.example/news/2");

    await handleHorizonScan(memory.db, job);
    expect(urls()).toEqual(["https://ico.example/news/1", "https://ico.example/news/2"]);
  });

  it.each([[[2]], [[0]], [["1"]], [[1, 1.5]], [[null]]])(
    "takes a triage naming %j, of one page, for unreadable and judges the page again",
    async (keep) => {
      mocks.readSourceListing.mockResolvedValue([listed(1)]);
      model(keep as number[]);
      await expect(handleHorizonScan(memory.db, job)).rejects.toThrow("triage could not be read");
      expect(memory.rows("horizon_seen_pages")).toEqual([]);
      model([1]);
      await handleHorizonScan(memory.db, job);
      expect(memory.rows("horizon_updates")).toHaveLength(1);
    },
  );

  it("doesn't let a run hide pages from criteria changed while it ran", async () => {
    mocks.readSourceListing.mockResolvedValue([listed(1), listed(2)]);
    mocks.completeText.mockImplementation(async (args: { systemPrompt: string }) => {
      if (!isTriage(args)) return JSON.stringify({ relevant: false });
      // As the database does with the change.
      scan().criteria_revision = 2;
      memory.tables.horizon_seen_pages = [];
      return JSON.stringify({ keep: [1] });
    });
    await handleHorizonScan(memory.db, job);
    model([1, 2]);
    await handleHorizonScan(memory.db, job);
    expect(scan().last_run).toMatchObject({ checked: 2, added: 2 });
    await handleHorizonScan(memory.db, job);
    expect(scan().last_run).toMatchObject({ checked: 0 });
  });

  it("tells a refused model account apart, without a retry", async () => {
    mocks.readSourceListing.mockResolvedValue([listed(1)]);
    mocks.completeText.mockRejectedValue(
      Object.assign(new Error("Unauthorized"), { statusCode: 401, responseBody: "" }),
    );
    await handleHorizonScan(memory.db, job);
    expect(scan()).toMatchObject({ run_state: "idle", last_error: "model_refused" });
  });

  it("says when there is no model to run on", async () => {
    mocks.resolveModel.mockResolvedValue({ ok: false, code: "model_required", detail: "" });
    await handleHorizonScan(memory.db, job);
    expect(scan()).toMatchObject({ last_error: "no_model", status: "active" });
  });

  it("pauses an organization's scan once the person it runs as has left", async () => {
    seed({ org_id: ORG, visibility: "organization" });
    await handleHorizonScan(memory.db, job);
    expect(scan()).toMatchObject({ status: "paused", last_error: "owner_left", run_state: "idle" });
    expect(mocks.settings).not.toHaveBeenCalled();
  });

  it("ends quietly when the scan is deleted or paused before it starts", async () => {
    seed({ status: "paused" });
    await handleHorizonScan(memory.db, job);
    expect(scan().run_state).toBe("idle");
    memory.tables.horizon_scans = [];
    await handleHorizonScan(memory.db, job);
    expect(mocks.settings).not.toHaveBeenCalled();
  });

  it("is idle again, with a reason, after failing for good", async () => {
    seed({ run_state: "running" });
    await markHorizonScanFailed(memory.db, job);
    expect(scan()).toMatchObject({ run_state: "idle", last_error: "failed" });
  });
});

describe("the sweep for due scans", () => {
  it("queues each due scan once and moves its schedule on", async () => {
    seed({ run_state: "idle" });
    memory.rows("horizon_scans").push(
      scanRow({ id: "later", next_run_at: "2999-01-01T00:00:00.000Z" }),
      scanRow({ id: "paused", status: "paused" }),
    );

    expect(await queueDueHorizonScans(memory.db)).toBe(1);
    expect(await queueDueHorizonScans(memory.db)).toBe(0);

    expect(mocks.enqueueDbJob).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueDbJob.mock.calls[0][1]).toMatchObject({
      kind: "horizon.scan", payload: { scan_id: SCAN }, dedupeKey: `horizon.scan:${SCAN}`,
    });
    expect(scan().run_state).toBe("queued");
    expect(Date.parse(scan().next_run_at as string)).toBeGreaterThan(Date.now() + 23 * 3_600_000);
  });

  it("starts no second run beside one under way", async () => {
    seed({ run_state: "running" });
    expect(await queueDueHorizonScans(memory.db)).toBe(0);
    // As "Run now" finds it, having read it a moment too early.
    const early = { ...scan(), run_state: "idle" } as unknown as ScanRow;
    expect(await queueHorizonRun(memory.db, early)).toMatchObject({ run_state: "running" });
    expect(mocks.enqueueDbJob).not.toHaveBeenCalled();
    scan().run_state = "idle";
    expect(await queueDueHorizonScans(memory.db)).toBe(1);
  });

  it("leaves a scan due when its job can't be queued", async () => {
    seed({ run_state: "idle" });
    mocks.enqueueDbJob.mockRejectedValue(new Error("down"));
    await expect(queueDueHorizonScans(memory.db)).rejects.toThrow("down");
    expect(scan()).toMatchObject({ run_state: "idle", next_run_at: "2026-01-01T00:00:00.000Z" });
  });
});
