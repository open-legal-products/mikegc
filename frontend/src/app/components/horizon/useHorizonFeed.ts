import { useEffect, useRef, useState } from "react";
import type { HorizonUpdate, HorizonView } from "@mike/contracts";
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

/** How many updates one request can mark. */
const MARK_LIMIT = 100;

const belongs = (update: HorizonUpdate, view: HorizonView) =>
  view === "dismissed"
    ? !!update.dismissed_at
    : !update.dismissed_at && (view === "inbox" || !!update.saved_at);

type Page = { key: string; rows: HorizonUpdate[]; next: number | null };

/** The updates a query finds, page by page, and the marks made on them. */
export function useHorizonFeed(
  workspace: string,
  /** Null while the feed isn't shown, when nothing is read. */
  query: HorizonFeedQuery | null,
  /** Changes when a scan may have found more. */
  revision: number,
) {
  // Rows and errors are kept with the query that produced them, so a change
  // shows the loading state at once and a late answer is never drawn.
  const queryKey = JSON.stringify(query);
  const [page, setPage] = useState<Page | null>(null);
  const [listError, setListError] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const rows = page?.key === queryKey ? page.rows : null;
  const error = listError?.key === queryKey ? listError.message : null;

  // A run's progress refreshes the first page; more pages than that are being
  // read, and would be cut short under the reader.
  const scrolled = useRef(false);
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    scrolled.current = (page?.rows.length ?? 0) > 50;
    shownKey.current = page?.key ?? null;
  }, [page]);
  useEffect(() => {
    if (queryKey === "null" || (shownKey.current === queryKey && scrolled.current)) return;
    const controller = new AbortController();
    listHorizonUpdates(workspace, JSON.parse(queryKey) as HorizonFeedQuery, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setPage({ key: queryKey, rows: result.updates, next: result.next_offset });
        setListError(null);
        setLoadMoreError(false);
      })
      .catch((e) => {
        // A quiet refresh that fails leaves the rows it would have replaced.
        if (controller.signal.aborted || shownKey.current === queryKey) return;
        setListError({
          key: queryKey,
          message: userFacingApiError(e, "The updates couldn't be loaded. Try again."),
        });
      });
    return () => controller.abort();
  }, [workspace, queryKey, revision, attempt]);

  async function loadMore() {
    if (!query || !page || page.key !== queryKey || page.next === null || loadingMore) return;
    const offset = page.next;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const result = await listHorizonUpdates(workspace, { ...query, offset });
      setPage((current) => {
        if (current?.key !== queryKey || current.next !== offset) return current;
        const seen = new Set(current.rows.map((row) => row.id));
        return {
          key: queryKey,
          rows: [...current.rows, ...result.updates.filter((row) => !seen.has(row.id))],
          next: result.next_offset,
        };
      });
    } catch {
      // The load-more row says so and offers a retry.
      setLoadMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  /** Mark updates, and return those that couldn't be. */
  async function mark(updates: HorizonUpdate[], state: UpdateMark): Promise<HorizonUpdate[]> {
    const batches: HorizonUpdate[][] = [];
    for (let i = 0; i < updates.length; i += MARK_LIMIT)
      batches.push(updates.slice(i, i + MARK_LIMIT));
    const { values, firstError } = await settleBulkRequests(batches, (batch) =>
      markHorizonUpdates(batch.map((update) => update.id), state),
    );
    const marked = new Map(values.flatMap((value) => value.ids.map((id) => [id, value.state])));
    const failed = updates.filter((update) => !marked.has(update.id));
    setPage((current) => {
      if (!current) return current;
      const { view } = JSON.parse(current.key) as HorizonFeedQuery;
      const kept = current.rows
        .map((row) => ({ ...row, ...marked.get(row.id) }))
        .filter((row) => belongs(row, view));
      const gone = current.rows.length - kept.length;
      // Every row loaded is gone and there are more: read them, as at first.
      if (kept.length === 0 && current.next !== null) return null;
      return {
        ...current,
        rows: kept,
        // The rows after a removed one moved up; page from where they are.
        next: current.next === null ? null : Math.max(0, current.next - gone),
      };
    });
    setAttempt((n) => n + 1);
    if (failed.length > 0) {
      const action = markAction(state);
      if (failed.length === updates.length && firstError) notifyError(firstError, { action });
      else
        notifyPartialFailure(
          `${failed.length} of ${count(updates.length, "update")} couldn't be changed. They may have been deleted.`,
          { action, onRetry: () => void mark(failed, state) },
        );
    }
    return failed;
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
    loadMoreError,
    loadMore,
    mark,
  };
}

export type HorizonFeedState = ReturnType<typeof useHorizonFeed>;
