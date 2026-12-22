// Where a run looks: the pages its sources list, and what a web search finds.

import { createHash } from "node:crypto";
import { mapWithConcurrency } from "../../lib/concurrency";
import { streamChatWithTools } from "../../lib/llm";
import {
  readSourceListing,
  searchWeb,
  webSearchAccountFor,
  webSearchPlanFor,
  type WebSearchAccount,
} from "../../lib/webSearch";
import { FREQUENCY_MS, type HorizonModel, type ScanRow } from "./horizon.shared";

/** A development older than this is not news. */
export const MAX_AGE_DAYS = 30;
const MAX_QUERIES = 6;
const SOURCE_TIMEOUT_MS = 25_000;
const SEARCH_TIMEOUT_MS = 90_000;

export type Candidate = {
  url: string;
  key: string;
  title: string;
  excerpt: string | null;
  publishedOn: string | null;
  sourceName: string;
};

export type Found = {
  candidates: Candidate[];
  failedSources: string[];
  webSearch: "completed" | "failed" | "off";
  /** The account that also reads pages, when the person's search service can. */
  account: WebSearchAccount | null;
};

/** One key per page, however it was linked to. */
export function urlKey(raw: string): string {
  const url = new URL(raw);
  url.hash = "";
  for (const name of [...url.searchParams.keys()]) {
    if (/^(?:utm_|fbclid$|gclid$|mc_[ce]id$)/i.test(name)) url.searchParams.delete(name);
  }
  url.searchParams.sort();
  const path = url.pathname.replace(/\/+$/, "");
  const normal = `${url.hostname.replace(/^www\./, "")}${path}${url.search}`;
  return createHash("sha256").update(normal).digest("hex");
}

/**
 * This run's searches: topics by jurisdiction, and nothing else. The scan's
 * description can name a client or a matter, so it never leaves for a search
 * service. When there are more pairs than searches, runs take turns.
 */
export function searchQueries(
  scan: Pick<ScanRow, "topics" | "jurisdictions" | "frequency">,
  now: Date,
): string[] {
  const places = scan.jurisdictions.length ? scan.jurisdictions : [""];
  const pairs = scan.topics.flatMap((topic) => places.map((place) => `${place} ${topic}`.trim()));
  const month = now.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const turn = Math.floor(now.getTime() / FREQUENCY_MS[scan.frequency]);
  const start = pairs.length > MAX_QUERIES ? (turn * MAX_QUERIES) % pairs.length : 0;
  return [...pairs.slice(start), ...pairs.slice(0, start)]
    .slice(0, MAX_QUERIES)
    .map((pair) => `${pair} new law regulation guidance ${month}`);
}

type Page = { url: string; title: string; excerpt: string | null };

/** The model's own search tool, for people whose model searches the web itself. */
async function searchWithProvider(
  scan: ScanRow,
  model: HorizonModel,
  queries: string[],
  signal: AbortSignal,
): Promise<Page[] | null> {
  const pages: Page[] = [];
  let searched = false;
  await streamChatWithTools({
    model: model.model,
    systemPrompt:
      "Run each search below once with your web search tool. Prefer official sources. Then answer with the single word DONE.",
    messages: [{ role: "user", content: queries.join("\n") }],
    providerWebSearch: { maxSearches: queries.length },
    callbacks: {
      onWebSearch: (event) => {
        if (event.kind !== "search_finished" || event.failed) return;
        searched = true;
        for (const { url, title } of event.results)
          pages.push({ url, title: title ?? url, excerpt: null });
      },
    },
    apiKeys: model.apiKeys,
    abortSignal: signal,
    usage: { userId: scan.user_id, orgId: scan.org_id, surface: "horizon_scan" },
  });
  return searched ? pages : null;
}

async function searchForScan(
  scan: ScanRow,
  model: HorizonModel,
  signal: AbortSignal,
): Promise<{ status: Found["webSearch"]; pages: Page[]; account: WebSearchAccount | null }> {
  const plan = scan.search_web
    ? webSearchPlanFor(model.settings.web_search, model.model, model.apiKeys)
    : null;
  const account = webSearchAccountFor(plan, model.apiKeys);
  const queries = searchQueries(scan, new Date());
  if (!plan || !queries.length) return { status: "off", pages: [], account };
  if (plan === "provider") {
    // A model failure here is the run's failure: the same model judges the
    // results, so it is left to throw.
    const pages = await searchWithProvider(
      scan,
      model,
      queries,
      AbortSignal.any([signal, AbortSignal.timeout(SEARCH_TIMEOUT_MS)]),
    );
    return { status: pages ? "completed" : "failed", pages: pages ?? [], account };
  }
  // One at a time: search services pace requests per key.
  const pages: Page[] = [];
  let completed = 0;
  for (const query of queries) {
    try {
      const results = await searchWeb(query, { account, signal });
      completed += 1;
      for (const { url, title, snippet } of results)
        pages.push({ url, title, excerpt: snippet || null });
    } catch {
      // The service refused or failed; the run says the search failed, and
      // the listed sources still count. An aborted run stops here.
      signal.throwIfAborted();
    }
  }
  return { status: completed ? "completed" : "failed", pages, account };
}

const oldestDay = (now: Date) =>
  new Date(now.getTime() - MAX_AGE_DAYS * 86_400_000).toISOString().slice(0, 10);

/** Whether a known date puts a page outside the window a scan reports on. */
export const isStale = (publishedOn: string | null, now = new Date()) =>
  publishedOn !== null && publishedOn < oldestDay(now);

export async function findCandidates(
  scan: ScanRow,
  model: HorizonModel,
  signal: AbortSignal,
): Promise<Found> {
  const failedSources: string[] = [];
  const [listings, search] = await Promise.all([
    mapWithConcurrency(scan.sources, 5, async (source) => {
      try {
        const pages = await readSourceListing(source.url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(SOURCE_TIMEOUT_MS)]),
        });
        return pages.map((page) => ({ ...page, sourceName: source.name }));
      } catch {
        // Named to the person in the scan's last run.
        signal.throwIfAborted();
        failedSources.push(source.name);
        return [];
      }
    }),
    searchForScan(scan, model, signal),
  ]);
  const lists = [
    ...listings,
    search.pages.map((page) => ({
      ...page,
      publishedOn: null,
      sourceName: URL.canParse(page.url) ? new URL(page.url).hostname.replace(/^www\./, "") : "",
    })),
  ];
  // The source pages themselves are listings, not developments.
  const taken = new Set(scan.sources.map((source) => urlKey(source.url)));
  const candidates: Candidate[] = [];
  // A turn each, so that one long feed cannot crowd out the other sources.
  for (let i = 0; i < Math.max(...lists.map((list) => list.length)); i++) {
    for (const list of lists) {
      const page = list[i];
      if (!page || !/^https?:/i.test(page.url) || !URL.canParse(page.url)) continue;
      const key = urlKey(page.url);
      if (taken.has(key) || isStale(page.publishedOn)) continue;
      taken.add(key);
      candidates.push({ ...page, key });
    }
  }
  return { candidates, failedSources, webSearch: search.status, account: search.account };
}
