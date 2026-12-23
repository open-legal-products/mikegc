import { useCallback, useEffect, useRef, useState } from "react";
import type {
  HorizonMarked,
  HorizonSharedTerms,
  HorizonUpdate,
  HorizonView,
} from "@mike/contracts";
import {
  listHorizonUpdates,
  markHorizonUpdates,
  type HorizonFeedQuery,
} from "@/app/lib/mikeApi";
import { settleBulkRequests } from "@/app/lib/bulkRequests";
import {
  notifyError,
  notifyPartialFailure,
  userFacingApiError,
} from "@/app/lib/userFacingError";
import { count, markAction, type UpdateMark } from "./horizonLabels";
import { createRequestQueue } from "./requestQueue";

/** How many updates one request can mark. */
const MARK_LIMIT = 100;
/** How many updates the server lists at a time. */
const PAGE_SIZE = 50;

const belongs = (update: HorizonUpdate, view: HorizonView) =>
  view === "dismissed"
    ? !!update.dismissed_at
    : !update.dismissed_at && (view === "inbox" || !!update.saved_at);

type Page = { key: string; rows: HorizonUpdate[]; next: number | null };

/** The page with only the marks that were made changed, less the rows they moved elsewhere. */
function withMarks(page: Page, marked: Map<string, HorizonMarked["state"]>): Page | null {
  const { view } = JSON.parse(page.key) as HorizonFeedQuery;
  const rows = page.rows
    .map((row) => ({ ...row, ...marked.get(row.id) }))
    .filter((row) => belongs(row, view));
  // Every row loaded is gone and there are more: read them, as at first.
  if (rows.length === 0 && page.next !== null) return null;
  const gone = page.rows.length - rows.length;
  // The rows after a removed one moved up; page from where they are.
  return { ...page, rows, next: page.next === null ? null : Math.max(0, page.next - gone) };
}

/** The updates a query finds, page by page, and the marks made on them. */
export function useHorizonFeed(
  workspace: string,
  /** Null while the feed isn't shown, when nothing is read. */
  query: HorizonFeedQuery | null,
  /** Changes when a scan may have found more. */
  revision: number,
  /** Told what the shared updates are about. Must keep its identity between renders. */
  onSharedTerms?: (terms: HorizonSharedTerms) => void,
) {
  // Rows and errors are kept with the query that produced them, so a change
  // shows the loading state at once and a late answer is never drawn.
  const queryKey = JSON.stringify(query);
  const [page, showPage] = useState<Page | null>(null);
  // The page as last changed, which a render may not have caught up with: what
  // requests that finish close together have to agree on.
  const latest = useRef<Page | null>(null);
  const setPage = useCallback((next: Page | null) => {
    latest.current = next;
    showPage(next);
  }, []);
  const [listError, setListError] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The latest request for more, until it succeeds. */
  const [more, setMore] = useState<{ key: string; failed: boolean } | null>(null);
  const [marks] = useState(createRequestQueue);
  const rows = page?.key === queryKey ? page.rows : null;
  const error = listError?.key === queryKey ? listError.message : null;
  const loadingMore = more?.key === queryKey && !more.failed;

  useEffect(() => {
    if (queryKey === "null") return;
    const before = latest.current;
    const shown = before?.key === queryKey;
    // A run's progress refreshes the first page; more pages than that are being
    // read, and would be cut short under the reader.
    if (shown && before.rows.length > PAGE_SIZE) return;
    const controller = new AbortController();
    listHorizonUpdates(workspace, JSON.parse(queryKey) as HorizonFeedQuery, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.shared_terms) onSharedTerms?.(result.shared_terms);
        // More was read, or a mark was made, while this was on its way: what is
        // shown is newer. A mark asks for another read itself.
        if (latest.current?.key === queryKey && latest.current !== before) return;
        setPage({ key: queryKey, rows: result.updates, next: result.next_offset });
        setListError(null);
        setMore((current) => (current?.failed ? null : current));
      })
      .catch((e) => {
        // A quiet refresh that fails leaves the rows it would have replaced.
        if (controller.signal.aborted || latest.current?.key === queryKey) return;
        setListError({
          key: queryKey,
          message: userFacingApiError(e, "The updates couldn't be loaded. Try again."),
        });
      });
    return () => controller.abort();
  }, [workspace, queryKey, revision, attempt, setPage, onSharedTerms]);

  async function loadMore() {
    if (!query || loadingMore) return;
    const mine = { key: queryKey, failed: false };
    setMore(mine);
    // The list may have changed since, and be loading more of its own.
    const settle = (next: typeof more) =>
      setMore((current) => (current === mine ? next : current));
    try {
      for (;;) {
        // A mark can take rows out of the list and move the rest up, so where
        // to read from is known only once none is under way.
        await marks.idle();
        const from = latest.current;
        if (from?.key !== queryKey || from.next === null) break;
        const marked = marks.count();
        const result = await listHorizonUpdates(workspace, { ...query, offset: from.next });
        const now = latest.current;
        if (now?.key !== queryKey) break;
        if (marks.count() !== marked || now.next !== from.next) continue;
        const seen = new Set(now.rows.map((row) => row.id));
        setPage({
          key: queryKey,
          rows: [...now.rows, ...result.updates.filter((row) => !seen.has(row.id))],
          next: result.next_offset,
        });
        break;
      }
      settle(null);
    } catch {
      // The load-more row says so and offers a retry.
      settle({ key: queryKey, failed: true });
    }
  }

  /** Mark updates, and say which couldn't be, now and after each retry. */
  async function mark(
    updates: HorizonUpdate[],
    state: UpdateMark,
    onSettled: (failed: HorizonUpdate[]) => void,
  ) {
    const batches: HorizonUpdate[][] = [];
    for (let i = 0; i < updates.length; i += MARK_LIMIT)
      batches.push(updates.slice(i, i + MARK_LIMIT));
    const { failed, firstError } = await marks.run(async () => {
      const { values, firstError } = await settleBulkRequests(batches, (batch) =>
        markHorizonUpdates(batch.map((update) => update.id), state),
      );
      const marked = new Map(values.flatMap((value) => value.ids.map((id) => [id, value.state])));
      const current = latest.current;
      if (current) setPage(withMarks(current, marked));
      setAttempt((n) => n + 1);
      return { failed: updates.filter((update) => !marked.has(update.id)), firstError };
    });
    onSettled(failed);
    if (failed.length > 0) {
      const action = markAction(state);
      if (failed.length === updates.length && firstError) notifyError(firstError, { action });
      else
        notifyPartialFailure(
          `${failed.length} of ${count(updates.length, "update")} couldn't be changed. They may have been deleted.`,
          { action, onRetry: () => void mark(failed, state, onSettled) },
        );
    }
  }

  return {
    /** Names the list the rows are from. */
    key: queryKey,
    /** Null while they load. */
    rows,
    error,
    retry: () => {
      setListError(null);
      setAttempt((n) => n + 1);
    },
    hasMore: !error && page?.next != null,
    loadingMore,
    loadMoreError: more?.key === queryKey && more.failed,
    loadMore,
    mark,
  };
}

export type HorizonFeedState = ReturnType<typeof useHorizonFeed>;
