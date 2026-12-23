"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { HorizonScan, HorizonUpdate, HorizonView } from "@mike/contracts";
import { PillButtonUI } from "@mike/ui";
import { HorizonSkeuoIcon } from "@/app/components/shared/AppSidebarSkeuoIcons";
import { RowActions } from "@/app/components/shared/RowActions";
import { TableLoadMoreRow } from "@/app/components/shared/TableLoadMoreRow";
import {
  SkeletonCheckbox,
  SkeletonLine,
  TableBody,
  TableCell,
  TableEmptyState,
  TableFilters,
  TableHeaderCell,
  TableHeaderRow,
  TablePrimaryCell,
  TableRow,
  TableScrollArea,
  TableStickyCell,
} from "@/app/components/shared/TablePrimitive";
import { EmptyState } from "@/app/components/ui/empty-state";
import { UpdateMenuItems } from "./HorizonMenuItems";
import { SelectAll } from "./SelectAll";
import {
  RELEVANCE_DOT_CLASS,
  RELEVANCE_LABELS,
  formatHorizonDay,
  formatHorizonTime,
  isRunning,
  type UpdateMark,
} from "./horizonLabels";
import { horizonUpdateHref } from "./horizonRoutes";
import type { HorizonFeedState } from "./useHorizonFeed";
import { SHARED_WITH_ME, type HorizonFilters } from "./useHorizonFilters";
import type { RowSelection } from "./useRowSelection";

const RELEVANCE_OPTIONS = (["high", "medium", "low"] as const).map((value) => ({
  value,
  label: RELEVANCE_LABELS[value],
  dotClassName: RELEVANCE_DOT_CLASS[value],
}));
const SORT_OPTIONS = [
  { value: "relevance" as const, label: "Most relevant first" },
  { value: "newest" as const, label: "Last published first" },
];

const options = (values: string[]) => values.map((value) => ({ value, label: value }));

/** One view of the feed: what the workspace's scans found, the latest first. */
export function HorizonFeed({
  view,
  search,
  scans,
  feed,
  filters,
  jurisdictions,
  topics,
  onFilter: change,
  selection,
  onMark,
  onShare,
}: {
  view: HorizonView;
  search: string;
  /** Null until the first read. */
  scans: HorizonScan[] | null;
  feed: HorizonFeedState;
  filters: HorizonFilters;
  /** What can be filtered by. */
  jurisdictions: string[];
  topics: string[];
  onFilter: (patch: Partial<HorizonFilters>) => void;
  selection: RowSelection<HorizonUpdate>;
  onMark: (updates: HorizonUpdate[], state: UpdateMark) => void;
  onShare: (update: HorizonUpdate) => void;
}) {
  const router = useRouter();
  const { rows, error, retry, hasMore, loadingMore, loadMoreError, loadMore } = feed;
  const loading = rows === null || scans === null;
  const renderActions = (update: HorizonUpdate, close: () => void) => (
    <UpdateMenuItems
      updates={selection.targets(update)}
      onMark={onMark}
      onShare={onShare}
      close={close}
      onDeselect={selection.has(update) ? () => selection.keep([]) : undefined}
    />
  );

  const filtered =
    !!search ||
    Object.entries(filters).some(([name, value]) => name !== "sort" && value !== null);
  const known = scans ?? [];
  const running = known.some(isRunning);

  return (
    <>
      <TableScrollArea
        header={
          <TableHeaderRow>
            <TableStickyCell header>
              <SelectAll
                label="Select all updates"
                selection={selection}
                loading={loading}
                empty={!rows?.length}
              />
              <div className="flex items-center gap-1">
                <span>Update</span>
                <TableFilters
                  label="Filter by scan"
                  value={filters.scan}
                  allLabel="All scans"
                  options={[
                    ...known.map(({ id, name }) => ({ value: id, label: name })),
                    { value: SHARED_WITH_ME, label: "Shared with me" },
                  ]}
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
                  options={options(jurisdictions)}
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
                  options={options(topics)}
                  contentClassName="max-h-72 overflow-y-auto"
                  onChange={(topic) => change({ topic })}
                />
              </div>
            </TableHeaderCell>
            <TableHeaderCell className="w-28">
              <div className="flex items-center gap-1">
                <span>Found</span>
                <TableFilters
                  label="Sort updates"
                  value={filters.sort === "found" ? null : filters.sort}
                  allLabel="Last found first"
                  options={SORT_OPTIONS}
                  onChange={(sort) => change({ sort: sort ?? "found" })}
                />
              </div>
            </TableHeaderCell>
            <TableHeaderCell className="w-28">Key date</TableHeaderCell>
            <TableHeaderCell className="w-28">Published</TableHeaderCell>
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
                  onClick={retry}
                >
                  Try again
                </PillButtonUI>
              }
            />
          </TableEmptyState>
        ) : loading ? (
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
                selected={selection.has(update)}
                rightClickDropdown={(close) => renderActions(update, close)}
                onClick={() => router.push(horizonUpdateHref(update.id))}
              >
                <TablePrimaryCell
                  selected={selection.has(update)}
                  checkboxTitle={`Select ${update.title}`}
                  onSelectionChange={() => selection.toggle(update)}
                >
                  <span
                    aria-hidden="true"
                    className={`mr-2 h-1.5 w-1.5 shrink-0 rounded-full ${update.read_at ? "bg-transparent" : "bg-blue-600"}`}
                  />
                  <Link
                    href={horizonUpdateHref(update.id)}
                    title={update.title}
                    onClick={(event) => event.stopPropagation()}
                    className={`min-w-0 flex-1 truncate rounded text-left text-xs text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${update.read_at ? "" : "font-medium"}`}
                  >
                    {!update.read_at && <span className="sr-only">Unread: </span>}
                    {update.title}
                  </Link>
                  {update.shared_by && (
                    <span
                      title={`Shared by ${update.shared_by}`}
                      className="ml-2 shrink-0 text-xs text-gray-400"
                    >
                      Shared
                    </span>
                  )}
                </TablePrimaryCell>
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
                <TableCell className="w-28">{formatHorizonTime(update.created_at)}</TableCell>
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
          hasMore={hasMore}
          itemCount={rows?.length ?? 0}
          loadingMore={loadingMore}
          hasError={loadMoreError}
          onLoadMore={() => void loadMore()}
        />
      </TableScrollArea>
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
            <div className="flex min-w-0 items-center">
              <SkeletonCheckbox className="mr-[1.625rem]" />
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
          <TableCell className="w-28">
            <SkeletonLine className="w-16" />
          </TableCell>
          <TableCell className="w-8" />
        </TableRow>
      ))}
    </TableBody>
  );
}
