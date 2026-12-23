"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { HorizonScan, HorizonSharedTerms, HorizonUpdate, HorizonView } from "@mike/contracts";
import { PillButtonUI } from "@mike/ui";
import { HorizonSkeuoIcon } from "@/app/components/shared/AppSidebarSkeuoIcons";
import { PageHeader } from "@/app/components/shared/PageHeader";
import { SelectionActionsMenu } from "@/app/components/shared/SelectionActionsMenu";
import { TableEmptyState } from "@/app/components/shared/TablePrimitive";
import { TableToolbar } from "@/app/components/shared/TableToolbar";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  PERSONAL_WORKSPACE,
  useWorkspace,
} from "@/app/contexts/WorkspaceContext";
import { useDebouncedValue } from "@/app/hooks/useDebouncedValue";
import { useQueryParamTab } from "@/app/hooks/useQueryParamTab";
import { listHorizonScans } from "@/app/lib/mikeApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { HorizonFeed } from "./HorizonFeed";
import { ScanMenuItems, UpdateMenuItems } from "./HorizonMenuItems";
import { HorizonScanModal } from "./HorizonScanModal";
import { HorizonScans } from "./HorizonScans";
import { HorizonShareModal } from "./HorizonShareModal";
import { RUNNING_POLL_MS, isRunning, scanMatches, type UpdateMark } from "./horizonLabels";
import { rememberInAddress } from "./horizonRoutes";
import { useHorizonFeed } from "./useHorizonFeed";
import { useHorizonFilters } from "./useHorizonFilters";
import { useHorizonScanActions } from "./useHorizonScanActions";
import { useRowSelection } from "./useRowSelection";

type Tab = "updates" | "saved" | "dismissed" | "scans";
const TABS: { id: Tab; label: string }[] = [
  { id: "updates", label: "Updates" },
  { id: "saved", label: "Saved" },
  { id: "dismissed", label: "Dismissed" },
  { id: "scans", label: "Scans" },
];
const TAB_IDS = TABS.map(({ id }) => id);
const VIEWS: Record<Exclude<Tab, "scans">, HorizonView> = {
  updates: "inbox",
  saved: "saved",
  dismissed: "dismissed",
};

const SEARCH_DELAY_MS = 250;

/** Horizon Scanning for the signed-in account and its active workspace. */
export function HorizonWorkspace() {
  const { accountId, workspaceId } = useWorkspace();
  if (!accountId || !workspaceId)
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col">
        <TableEmptyState>
          <EmptyState
            icon={<HorizonSkeuoIcon />}
            title="Horizon Scanning"
            description="Sign in to follow legal and regulatory change."
          />
        </TableEmptyState>
      </div>
    );
  return <Horizon key={`${accountId}:${workspaceId}`} workspace={workspaceId} />;
}

/** The feed of what a workspace's scans found, and the scans themselves. */
function Horizon({ workspace }: { workspace: string }) {
  const { activeOrganization } = useWorkspace();
  const orgId = workspace === PERSONAL_WORKSPACE ? null : workspace;
  const [tab, setTab] = useQueryParamTab<Tab>(TAB_IDS, "updates");
  const params = useSearchParams();
  const [search, setSearch] = useState(() => params.get("q") ?? "");
  const query = useDebouncedValue(search, SEARCH_DELAY_MS).trim();
  useEffect(() => rememberInAddress({ q: query }), [query]);
  // Back and Forward bring back the search the address had. Only they are
  // followed: the page's own writes to it lag behind the typing.
  useEffect(() => {
    const restore = () =>
      setSearch(new URLSearchParams(window.location.search).get("q") ?? "");
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const [scans, setScans] = useState<HorizonScan[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Counts reads of the scans, so the feed can follow a run's progress. */
  const [revision, setRevision] = useState(0);
  /** Counts reads that have been answered, whether or not they worked. */
  const [looks, setLooks] = useState(0);
  const [sharedTerms, setSharedTerms] = useState<HorizonSharedTerms | null>(null);
  /** The scan being edited, "new" for one being set up, or null. */
  const [editing, setEditing] = useState<HorizonScan | "new" | null>(null);

  const [sharing, setSharing] = useState<HorizonUpdate | null>(null);

  const load = useCallback(
    (signal?: AbortSignal) =>
      listHorizonScans(workspace, signal).then(
        (next) => {
          if (signal?.aborted) return;
          setScans(next);
          setError(null);
          setRevision((n) => n + 1);
          setLooks((n) => n + 1);
        },
        (e) => {
          if (signal?.aborted) return;
          setError(userFacingApiError(e, "The scans couldn't be loaded. Try again."));
          setLooks((n) => n + 1);
        },
      ),
    [workspace],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // While a run is under way, its updates arrive one by one. `looks`
  // restarts the wait after each read, whether or not it worked.
  const running = !!scans?.some(isRunning);
  useEffect(() => {
    if (!running) return;
    const controller = new AbortController();
    const timer = setTimeout(() => void load(controller.signal), RUNNING_POLL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [running, looks, load]);

  /** Show a scan as the server returned it, without waiting for a reload. */
  const changed = (scan: HorizonScan) =>
    setScans((current) =>
      current?.some((other) => other.id === scan.id)
        ? current.map((other) => (other.id === scan.id ? scan : other))
        : [scan, ...(current ?? [])],
    );
  const removed = (id: string) => {
    setScans((current) => current?.filter((scan) => scan.id !== id) ?? null);
    setRevision((n) => n + 1);
  };

  const { filters, change, jurisdictions, topics } = useHorizonFilters(scans, sharedTerms);
  const view = tab === "scans" ? null : VIEWS[tab];
  const feed = useHorizonFeed(
    workspace,
    view && {
      view,
      sort: filters.sort,
      scan: filters.scan ?? undefined,
      relevance: filters.relevance ?? undefined,
      jurisdiction: filters.jurisdiction ?? undefined,
      topic: filters.topic ?? undefined,
      search: query || undefined,
    },
    revision,
    setSharedTerms,
  );
  const updateSelection = useRowSelection(feed.rows, feed.key);
  // What an action couldn't change stays selected, to be found and retried.
  const mark = (updates: HorizonUpdate[], state: UpdateMark) =>
    void feed.mark(updates, state, updateSelection.keep);

  const sharedScan = sharing && scans?.find((scan) => scan.id === sharing.scan_id);
  // Someone without a scan may still have updates shared with them.
  const nothingYet =
    scans?.length === 0 &&
    (view === null ||
      (view === "inbox" &&
        feed.rows?.length === 0 &&
        !query &&
        !filters.scan &&
        !filters.relevance));

  const shownScans =
    query && scans ? scans.filter((scan) => scanMatches(scan, query)) : scans;
  const scanSelection = useRowSelection(shownScans, tab);
  const scanActions = useHorizonScanActions({
    onChanged: changed,
    onRemoved: removed,
    onSettled: scanSelection.keep,
  });

  const selectionMenu = view
    ? updateSelection.selected.length > 0 && (
        <SelectionActionsMenu
          renderItems={(close) => (
            <UpdateMenuItems
              updates={updateSelection.selected}
              onMark={mark}
              onShare={setSharing}
              close={close}
              onDeselect={() => updateSelection.keep([])}
            />
          )}
        />
      )
    : scanSelection.selected.length > 0 && (
        <SelectionActionsMenu
          renderItems={(close) => (
            <ScanMenuItems
              scans={scanSelection.selected}
              actions={scanActions}
              onEdit={setEditing}
              close={close}
              onDeselect={() => scanSelection.keep([])}
            />
          )}
        />
      );

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Horizon Scanning</h1>
      <PageHeader
        breadcrumbs={[{ label: "Horizon Scanning", title: "Horizon Scanning" }]}
        actions={[
          // There from the start, so that loading doesn't move "New scan".
          !nothingYet && {
            type: "search",
            value: search,
            onChange: setSearch,
            placeholder: tab === "scans" ? "Search scans…" : "Search updates…",
          },
          { type: "new", title: "New scan", onClick: () => setEditing("new") },
        ]}
      />
      <TableToolbar
        items={TABS}
        active={tab}
        onChange={setTab}
        actions={selectionMenu || undefined}
      />
      {error && !scans ? (
        <TableEmptyState>
          <EmptyState
            tone="error"
            title="Unable to load Horizon Scanning"
            description={<span role="alert">{error}</span>}
            action={
              <PillButtonUI tone="black" size="sm" onClick={() => void load()}>
                Try again
              </PillButtonUI>
            }
          />
        </TableEmptyState>
      ) : nothingYet ? (
        <TableEmptyState>
          <EmptyState
            icon={<HorizonSkeuoIcon />}
            title="Follow legal change"
            description="Describe what matters to you or a client. A scan watches official sources and the web, and reports what is new, why it matters and where it says so."
            action={
              <PillButtonUI tone="black" size="sm" onClick={() => setEditing("new")}>
                Set up a scan
              </PillButtonUI>
            }
          />
        </TableEmptyState>
      ) : view === null ? (
        <HorizonScans
          scans={shownScans}
          inOrganization={orgId !== null}
          selection={scanSelection}
          actions={scanActions}
          onEdit={setEditing}
        />
      ) : (
        <HorizonFeed
          view={view}
          search={query}
          scans={scans}
          feed={feed}
          filters={filters}
          jurisdictions={jurisdictions}
          topics={topics}
          onFilter={change}
          selection={updateSelection}
          onMark={mark}
          onShare={setSharing}
        />
      )}
      {scanActions.confirmation}
      {sharing && sharedScan && (
        <HorizonShareModal
          update={sharing}
          scan={sharedScan}
          onClose={() => setSharing(null)}
        />
      )}
      {editing && (
        <HorizonScanModal
          scan={editing === "new" ? null : editing}
          orgId={orgId}
          organizationName={activeOrganization?.name ?? null}
          onClose={() => setEditing(null)}
          onSaved={(scan) => {
            changed(scan);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
