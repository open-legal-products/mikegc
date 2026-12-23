// One run of a scan: look, triage, read, assess, save. Each page is saved as
// it is judged, so a run that is cut short loses nothing, and the next one
// picks up what it did not get to.

import type { HorizonLastRun, HorizonRunError } from "@mike/contracts";
import { AppError } from "../../lib/appError";
import { getOrgRoleOrThrow } from "../../lib/access";
import { selectInBatches } from "../../lib/batchedQuery";
import { mapWithConcurrency } from "../../lib/concurrency";
import {
  isDeterministicProviderRefusal,
  isUserProviderRefusal,
  providerFailureLevel,
} from "../../lib/llm/providerErrors";
import { reportError } from "../../lib/observability/sentry";
import type { Db } from "../../lib/supabase";
import { readWebPage, type WebSearchAccount } from "../../lib/webSearch";
import { assessPage, chooseCandidates } from "./horizon.assess";
import { findCandidates, isStale, type Candidate } from "./horizon.candidates";
import { dbFailure, resolveHorizonModel, type HorizonModel, type ScanRow } from "./horizon.shared";

// Below the ten minutes after which the queue takes a job for crashed and
// starts it again beside this one.
const RUN_TIMEOUT_MS = 8 * 60_000;
const PAGE_TIMEOUT_MS = 40_000;
const MAX_TRIAGED = 100;
const MAX_ASSESSED = 15;
const REPORTED_TITLES = 60;

export type RunOutcome = { error: HorizonRunError | null; lastRun: HorizonLastRun | null };

/** The scan was deleted while it ran; there is nothing left to save to. */
export class ScanDeletedError extends AppError {
  constructor() {
    super("horizon.scan_deleted", "The scan was deleted during its run");
  }
}

function saved({ error }: { error: { code?: string } | null }, operation: string) {
  if (error?.code === "23503") throw new ScanDeletedError();
  if (error) throw dbFailure(error, operation);
}

async function unseen(db: Db, scan: ScanRow, candidates: Candidate[]): Promise<Candidate[]> {
  const keys = candidates.map((candidate) => candidate.key);
  const read = (table: string, more: Record<string, number> = {}) =>
    selectInBatches<{ url_key: string }>("Reading a scan's known pages", keys, (batch) => {
      let query = db.from(table).select("url_key").eq("scan_id", scan.id).in("url_key", batch);
      for (const [column, value] of Object.entries(more)) query = query.eq(column, value);
      return query;
    });
  // Both: changing what a scan watches for re-opens the pages it has judged,
  // but what it already reported stays reported.
  const known = await Promise.all([
    read("horizon_seen_pages", { criteria_revision: scan.criteria_revision }),
    read("horizon_updates"),
  ]);
  const seen = new Set(known.flat().map((row) => row.url_key));
  return candidates.filter((candidate) => !seen.has(candidate.key));
}

/** Under the criteria this run was judging by, which may have changed since. */
async function markSeen(db: Db, scan: ScanRow, pages: Candidate[]) {
  if (!pages.length) return;
  saved(
    await db.from("horizon_seen_pages").upsert(
      pages.map(({ key }) => ({
        scan_id: scan.id,
        criteria_revision: scan.criteria_revision,
        url_key: key,
      })),
      { onConflict: "scan_id,criteria_revision,url_key", ignoreDuplicates: true },
    ),
    "horizon.seen.write",
  );
}

async function pageText(
  candidate: Candidate,
  account: WebSearchAccount | null,
  signal: AbortSignal,
): Promise<{ text: string; basis: "page" | "excerpt" }> {
  try {
    const page = await readWebPage(candidate.url, {
      account,
      signal: AbortSignal.any([signal, AbortSignal.timeout(PAGE_TIMEOUT_MS)]),
    });
    return { text: page.text, basis: "page" };
  } catch {
    // Many official sites refuse automated readers. The headline still
    // reaches the feed, marked as all that could be read.
    signal.throwIfAborted();
    return { text: candidate.excerpt ?? candidate.title, basis: "excerpt" };
  }
}

/** Judge one page and save the outcome. Returns whether it made an update. */
async function assessAndSave(
  db: Db,
  scan: ScanRow,
  model: HorizonModel,
  candidate: Candidate,
  account: WebSearchAccount | null,
  signal: AbortSignal,
): Promise<boolean> {
  const { text, basis } = await pageText(candidate, account, signal);
  const assessment = await assessPage(scan, model, { candidate, text, basis, signal });
  if (!assessment) {
    // Left unseen, so the next run tries it again.
    reportError(
      new AppError("horizon.assessment_unreadable", "The model's page assessment could not be read"),
      { level: "warning", tags: { component: "horizon" } },
    );
    return false;
  }
  const isNews = assessment !== "irrelevant" && !isStale(assessment.published_on);
  if (isNews)
    saved(
      await db.from("horizon_updates").upsert(
        {
          ...assessment,
          basis,
          scan_id: scan.id,
          url: candidate.url,
          url_key: candidate.key,
          source_name: candidate.sourceName,
        },
        { onConflict: "scan_id,url_key", ignoreDuplicates: true },
      ),
      "horizon.update.write",
    );
  await markSeen(db, scan, [candidate]);
  return isNews;
}

export async function runHorizonScan(db: Db, scan: ScanRow): Promise<RunOutcome> {
  if (scan.org_id && !(await getOrgRoleOrThrow(scan.user_id, scan.org_id, db)))
    return { error: "owner_left", lastRun: null };
  const model = await resolveHorizonModel(db, scan.user_id, scan.org_id);
  if (!model.ok) return { error: "no_model", lastRun: null };

  const deadline = AbortSignal.timeout(RUN_TIMEOUT_MS);
  const lastRun: HorizonLastRun = { checked: 0, added: 0, failed_sources: [], web_search: "off" };
  try {
    const found = await findCandidates(scan, model, deadline);
    lastRun.failed_sources = found.failedSources;
    lastRun.web_search = found.webSearch;
    if (
      found.failedSources.length === scan.sources.length &&
      found.webSearch !== "completed"
    )
      return { error: "nothing_readable", lastRun };

    const candidates = (await unseen(db, scan, found.candidates)).slice(0, MAX_TRIAGED);
    lastRun.checked = candidates.length;
    if (!candidates.length) return { error: null, lastRun };

    const { data, error } = await db
      .from("horizon_updates")
      .select("title")
      .eq("scan_id", scan.id)
      .order("created_at", { ascending: false })
      .limit(REPORTED_TITLES);
    if (error) throw dbFailure(error, "horizon.reported.read");
    const chosen = await chooseCandidates(scan, model, {
      candidates,
      reported: ((data ?? []) as { title: string }[]).map((row) => row.title),
      signal: deadline,
    });
    // Chosen pages beyond this run's share stay unseen, for the next run.
    const kept = new Set(chosen);
    await markSeen(db, scan, candidates.filter((candidate) => !kept.has(candidate)));

    // The first failure stops the rest: a refused key would be refused again.
    const stop = new AbortController();
    const signal = AbortSignal.any([deadline, stop.signal]);
    let failure: { cause: unknown } | null = null;
    await mapWithConcurrency(chosen.slice(0, MAX_ASSESSED), 4, async (candidate) => {
      if (signal.aborted) return;
      try {
        if (await assessAndSave(db, scan, model, candidate, found.account, signal))
          lastRun.added += 1;
      } catch (cause) {
        failure ??= { cause };
        stop.abort();
      }
    });
    if (failure) throw (failure as { cause: unknown }).cause;
    deadline.throwIfAborted();
    return { error: null, lastRun };
  } catch (cause) {
    if (deadline.aborted) return { error: "timed_out", lastRun };
    if (!isDeterministicProviderRefusal(cause)) throw cause;
    // The scan shows it. Only the person's own key is theirs alone to fix.
    if (!isUserProviderRefusal(cause))
      reportError(cause, {
        level: providerFailureLevel(cause),
        tags: { component: "horizon" },
      });
    return { error: "model_refused", lastRun };
  }
}
