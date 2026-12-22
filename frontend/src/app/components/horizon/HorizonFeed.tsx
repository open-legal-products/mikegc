"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  HorizonRelevance,
  HorizonScan,
  HorizonSort,
  HorizonUpdate,
  HorizonView,
} from "@mike/contracts";
import { DropdownItem, DropdownSeparator, PillButtonUI } from "@mike/ui";
import { HorizonSkeuoIcon } from "@/app/components/shared/AppSidebarSkeuoIcons";
import { RowActions } from "@/app/components/shared/RowActions";
import { TableLoadMoreRow } from "@/app/components/shared/TableLoadMoreRow";
import {
  SkeletonLine,
  TableBody,
  TableCell,
  TableEmptyState,
  TableFilters,
  TableHeaderCell,
  TableHeaderRow,
  TableRow,
  TableScrollArea,
  TableStickyCell,
} from "@/app/components/shared/TablePrimitive";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  assistantPathWithHorizon,
  type HorizonDraft,
} from "@/app/lib/assistantHorizonLink";
import {
  listHorizonUpdates,
  markHorizonUpdate,
  type HorizonFeedQuery,
} from "@/app/lib/mikeApi";
import { notifyError, userFacingApiError } from "@/app/lib/userFacingError";
import { HorizonUpdateModal } from "./HorizonUpdateModal";
import {
  RELEVANCE_DOT_CLASS,
  RELEVANCE_LABELS,
  formatHorizonDay,
  isRunning,
  type UpdateMark,
} from "./horizonLabels";

const RELEVANCE_OPTIONS = (["high", "medium", "low"] as const).map((value) => ({
  value,
  label: RELEVANCE_LABELS[value],
  dotClassName: RELEVANCE_DOT_CLASS[value],
}));
const SORT_OPTIONS = [{ value: "newest" as const, label: "Newest first" }];

type Filters = {
  scan: string | null;
  relevance: HorizonRelevance | null;
  jurisdiction: string | null;
  topic: string | null;
  sort: HorizonSort;
};
const NO_FILTERS: Filters = {
  scan: null,
  relevance: null,
  jurisdiction: null,
  topic: null,
  sort: "relevance",
};

const options = (values: string[]) =>
  [...new Set(values)].sort().map((value) => ({ value, label: value }));

type Page = { key: string; rows: HorizonUpdate[]; next: number | null };

/** One view of the feed: what the workspace's scans found, most relevant first. */
export function HorizonFeed({
  workspace,
  view,
  scans,
  revision,
}: {
  workspace: string;
  view: HorizonView;
  /** Null until the first read. */
  scans: HorizonScan[] | null;
  /** Changes when a scan may have found more. */
  revision: number;
}) {
  const router = useRouter();
  const [filters, setFilters] = useState(NO_FILTERS);
  const query: HorizonFeedQuery = {
    view,
    sort: filters.sort,
    scan: filters.scan ?? undefined,
    relevance: filters.relevance ?? undefined,
    jurisdiction: filters.jurisdiction ?? undefined,
    topic: filters.topic ?? undefined,
  };
  // Rows and errors are kept with the query that produced them, so a change
  // shows the loading state at once and a late answer is never drawn.
  const queryKey = JSON.stringify(query);
  const [page, setPage] = useState<Page | null>(null);
  const [listError, setListError] = useState<{ key: string; message: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = page?.key === queryKey ? page.rows : null;
  const error = listError?.key === queryKey ? listError.message : null;
  // An update stays open after a mark that moves it out of this view.
  const [opened, setOpened] = useState<HorizonUpdate | null>(null);
  const open = openId ? (rows?.find((row) => row.id === openId) ?? opened) : null;

  // A run's progress refreshes the first page; more pages than that are being
  // read, and would be cut short under the reader.
  const scrolled = useRef(false);
  const shownKey = useRef<string | null>(null);
  useEffect(() => {
    scrolled.current = (page?.rows.length ?? 0) > 50;
    shownKey.current = page?.key ?? null;
  }, [page]);
  useEffect(() => {
    if (shownKey.current === queryKey && scrolled.current) return;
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
  }, [workspace, queryKey, revision, retry]);

  async function loadMore() {
    if (!page || page.key !== queryKey || page.next === null || loadingMore) return;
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

  const belongs = (update: HorizonUpdate) =>
    view === "dismissed"
      ? !!update.dismissed_at
      : !update.dismissed_at && (view === "inbox" || !!update.saved_at);

  async function mark(update: HorizonUpdate, state: UpdateMark) {
    try {
      const next = await markHorizonUpdate(update.id, state);
      setOpened((current) => (current?.id === next.id ? next : current));
      setPage((current) => {
        if (!current) return current;
        const kept = current.rows
          .map((row) => (row.id === next.id ? next : row))
          .filter(belongs);
        const gone = current.rows.length - kept.length;
        return {
          ...current,
          rows: kept,
          // The rows after a removed one moved up; page from where they are.
          next: current.next === null ? null : Math.max(0, current.next - gone),
        };
      });
      return true;
    } catch (e) {
      notifyError(e, {
        action: state.dismissed
          ? "dismiss the update"
          : state.saved
            ? "save the update"
            : "change the update",
      });
      return false;
    }
  }

  function show(update: HorizonUpdate) {
    setOpened(update);
    setOpenId(update.id);
    if (!update.read_at) void mark(update, { read: true });
  }
  const draft = (update: HorizonUpdate, kind: HorizonDraft) =>
    router.push(assistantPathWithHorizon(update.id, kind));

  const renderActions = (update: HorizonUpdate, close: () => void) => {
    const item = (label: string, act: () => void) => (
      <DropdownItem
        onSelect={() => {
          close();
          act();
        }}
      >
        {label}
      </DropdownItem>
    );
    return (
      <>
        {item("Open", () => show(update))}
        {item("Draft client alert", () => draft(update, "client_alert"))}
        {item("Draft internal update", () => draft(update, "internal_update"))}
        <DropdownSeparator />
        {item(update.saved_at ? "Remove from saved" : "Save", () =>
          void mark(update, { saved: !update.saved_at }),
        )}
        {item(update.read_at ? "Mark as unread" : "Mark as read", () =>
          void mark(update, { read: !update.read_at }),
        )}
        {item(update.dismissed_at ? "Move back to updates" : "Dismiss", () =>
          void mark(update, { dismissed: !update.dismissed_at }),
        )}
      </>
    );
  };

  const change = (patch: Partial<Filters>) =>
    setFilters((current) => ({ ...current, ...patch }));
  const filtered = Object.entries(filters).some(
    ([name, value]) => name !== "sort" && value !== null,
  );
  const known = scans ?? [];
  const running = known.some(isRunning);

  return (
    <>
      <TableScrollArea
        header={
          <TableHeaderRow>
            <TableStickyCell header>
              <div className="flex items-center gap-1">
                <span>Update</span>
                <TableFilters
                  label="Filter by scan"
                  value={filters.scan}
                  allLabel="All scans"
                  options={known.map(({ id, name }) => ({ value: id, label: name }))}
                  align="right"
                  onChange={(scan) => change({ scan })}
                />
              </div>
            </TableStickyCell>
            <TableHeaderCell className="ml-auto w-28">
              <div className="flex items-center gap-1">
                <span>Relevance</span>
                <TableFilters
                  label="Filter by relevance"
                  value={filters.relevance}
                  allLabel="Any relevance"
                  options={RELEVANCE_OPTIONS}
                  onChange={(relevance) => change({ relevance })}
                />
              </div>
            </TableHeaderCell>
            <TableHeaderCell className="w-36">
              <div className="flex items-center gap-1">
                <span>Jurisdiction</span>
                <TableFilters
                  label="Filter by jurisdiction"
                  value={filters.jurisdiction}
                  allLabel="All jurisdictions"
                  options={options(known.flatMap((scan) => scan.jurisdictions))}
                  contentClassName="max-h-72 overflow-y-auto"
                  onChange={(jurisdiction) => change({ jurisdiction })}
                />
              </div>
            </TableHeaderCell>
            <TableHeaderCell className="w-40">
              <div className="flex items-center gap-1">
                <span>Topic</span>
                <TableFilters
                  label="Filter by topic"
                  value={filters.topic}
                  allLabel="All topics"
                  options={options(known.flatMap((scan) => scan.topics))}
                  contentClassName="max-h-72 overflow-y-auto"
                  onChange={(topic) => change({ topic })}
                />
              </div>
            </TableHeaderCell>
            <TableHeaderCell className="w-28">Key date</TableHeaderCell>
            <TableHeaderCell className="w-28">
              <div className="flex items-center gap-1">
                <span>Published</span>
                <TableFilters
                  label="Sort updates"
                  value={filters.sort === "newest" ? "newest" : null}
                  allLabel="Most relevant first"
                  options={SORT_OPTIONS}
                  onChange={(sort) => change({ sort: sort ?? "relevance" })}
                />
              </div>
            </TableHeaderCell>
            <TableHeaderCell className="w-8" />
          </TableHeaderRow>
        }
      >
        {error ? (
          <TableEmptyState>
            <EmptyState
              tone="error"
              title="Unable to load updates"
              description={<span role="alert">{error}</span>}
              action={
                <PillButtonUI
                  tone="black"
                  size="sm"
                  onClick={() => {
                    setListError(null);
                    setRetry((n) => n + 1);
                  }}
                >
                  Try again
                </PillButtonUI>
              }
            />
          </TableEmptyState>
        ) : rows === null || scans === null ? (
          <LoadingRows />
        ) : rows.length === 0 ? (
          <TableEmptyState>
            {filtered ? (
              <p className="text-sm text-gray-400">No updates found</p>
            ) : view === "saved" ? (
              <EmptyState
                icon={<HorizonSkeuoIcon />}
                title="Nothing saved"
                description="Save an update to keep it here."
              />
            ) : view === "dismissed" ? (
              <p className="text-sm text-gray-400">Nothing dismissed</p>
            ) : (
              <EmptyState
                icon={<HorizonSkeuoIcon />}
                title={running ? "Scanning" : "Nothing new"}
                description={
                  running
                    ? "Updates appear here as they are found. This can take a few minutes, and carries on if you leave."
                    : "New developments appear here after each scan. The Scans tab shows what the last run checked."
                }
              />
            )}
          </TableEmptyState>
        ) : (
          <TableBody>
            {rows.map((update) => (
              <TableRow
                key={update.id}
                rightClickDropdown={(close) => renderActions(update, close)}
                onClick={() => show(update)}
              >
                <TableStickyCell>
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${update.read_at ? "bg-transparent" : "bg-blue-600"}`}
                    />
                    <button
                      type="button"
                      title={update.title}
                      onClick={(event) => {
                        event.stopPropagation();
                        show(update);
                      }}
                      className={`min-w-0 flex-1 truncate rounded text-left text-xs text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${update.read_at ? "" : "font-medium"}`}
                    >
                      {!update.read_at && <span className="sr-only">Unread: </span>}
                      {update.title}
                    </button>
                  </div>
                </TableStickyCell>
                <TableCell className="ml-auto w-28">
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 rounded-full ${RELEVANCE_DOT_CLASS[update.relevance]}`}
                    />
                    {RELEVANCE_LABELS[update.relevance]}
                  </span>
                </TableCell>
                <TableCell className="w-36 pr-3" title={update.jurisdiction ?? undefined}>
                  {update.jurisdiction ?? <Missing />}
                </TableCell>
                <TableCell className="w-40 pr-3" title={update.topic ?? undefined}>
                  {update.topic ?? <Missing />}
                </TableCell>
                <TableCell className="w-28" title={update.key_date_label ?? undefined}>
                  {update.key_date ? formatHorizonDay(update.key_date) : <Missing />}
                </TableCell>
                <TableCell className="w-28">
                  {update.published_on ? (
                    formatHorizonDay(update.published_on)
                  ) : (
                    <Missing label="Not dated" />
                  )}
                </TableCell>
                <div
                  className="flex w-8 shrink-0 justify-end"
                  onClick={(event) => event.stopPropagation()}
                >
                  <RowActions
                    ariaLabel={`Actions for ${update.title}`}
                    renderItems={(close) => renderActions(update, close)}
                  />
                </div>
              </TableRow>
            ))}
          </TableBody>
        )}
        <TableLoadMoreRow
          loading={rows === null}
          hasMore={!error && page?.next != null}
          itemCount={rows?.length ?? 0}
          loadingMore={loadingMore}
          hasError={loadMoreError}
          onLoadMore={() => void loadMore()}
        />
      </TableScrollArea>
      {open && (
        <HorizonUpdateModal
          update={open}
          scanName={known.find((scan) => scan.id === open.scan_id)?.name ?? null}
          onMark={(state) => mark(open, state)}
          onDraft={(kind) => draft(open, kind)}
          onClose={() => setOpenId(null)}
        />
      )}
    </>
  );
}

function Missing({ label = "None" }: { label?: string }) {
  return <span className="text-gray-400">{label}</span>;
}

function LoadingRows() {
  return (
    <TableBody>
      <span role="status" className="sr-only">
        Loading updates…
      </span>
      {["w-56", "w-44", "w-64", "w-52", "w-48"].map((width) => (
        <TableRow key={width} interactive={false}>
          <TableStickyCell hover={false}>
            <div className="flex min-w-0 items-center pl-3.5">
              <SkeletonLine className={`h-3.5 max-w-full ${width}`} />
            </div>
          </TableStickyCell>
          <TableCell className="ml-auto w-28">
            <SkeletonLine className="w-14" />
          </TableCell>
          <TableCell className="w-36">
            <SkeletonLine className="w-24" />
          </TableCell>
          <TableCell className="w-40">
            <SkeletonLine className="w-28" />
          </TableCell>
          <TableCell className="w-28">
            <SkeletonLine className="w-16" />
          </TableCell>
          <TableCell className="w-28">
            <SkeletonLine className="w-16" />
          </TableCell>
          <TableCell className="w-8" />
        </TableRow>
      ))}
    </TableBody>
  );
}
