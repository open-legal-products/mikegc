"use client";

import { useCallback, useEffect, useState } from "react";
import type { HorizonScan, HorizonView } from "@mike/contracts";
import { PillButtonUI } from "@mike/ui";
import { HorizonSkeuoIcon } from "@/app/components/shared/AppSidebarSkeuoIcons";
import { PageHeader } from "@/app/components/shared/PageHeader";
import { TableEmptyState } from "@/app/components/shared/TablePrimitive";
import { TableToolbar } from "@/app/components/shared/TableToolbar";
import { EmptyState } from "@/app/components/ui/empty-state";
import {
  PERSONAL_WORKSPACE,
  useWorkspace,
} from "@/app/contexts/WorkspaceContext";
import { listHorizonScans } from "@/app/lib/mikeApi";
import { userFacingApiError } from "@/app/lib/userFacingError";
import { HorizonFeed } from "./HorizonFeed";
import { HorizonScanModal } from "./HorizonScanModal";
import { HorizonScans } from "./HorizonScans";
import { isRunning } from "./horizonLabels";

type Tab = HorizonView | "scans";
const TABS: { id: Tab; label: string }[] = [
  { id: "inbox", label: "Updates" },
  { id: "saved", label: "Saved" },
  { id: "dismissed", label: "Dismissed" },
  { id: "scans", label: "Scans" },
];
/** How often a scan that is running is looked at again. */
const RUNNING_POLL_MS = 10_000;

/** Horizon for the signed-in account and its active workspace. */
export function HorizonWorkspace() {
  const { accountId, workspaceId } = useWorkspace();
  if (!accountId || !workspaceId)
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col">
        <TableEmptyState>
          <EmptyState
            icon={<HorizonSkeuoIcon />}
            title="Horizon"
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
  const [tab, setTab] = useState<Tab>("inbox");
  const [scans, setScans] = useState<HorizonScan[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Counts reads of the scans, so the feed can follow a run's progress. */
  const [revision, setRevision] = useState(0);
  /** The scan being edited, "new" for one being set up, or null. */
  const [editing, setEditing] = useState<HorizonScan | "new" | null>(null);

  const load = useCallback(
    (signal?: AbortSignal) =>
      listHorizonScans(workspace, signal).then(
        (next) => {
          if (signal?.aborted) return;
          setScans(next);
          setError(null);
          setRevision((n) => n + 1);
        },
        (e) => {
          if (signal?.aborted) return;
          setError(userFacingApiError(e, "The scans couldn't be loaded. Try again."));
        },
      ),
    [workspace],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // While a run is under way, its updates arrive one by one. `revision` and
  // `error` restart the wait after each look, whether or not it worked.
  const running = !!scans?.some(isRunning);
  useEffect(() => {
    if (!running) return;
    const controller = new AbortController();
    const timer = setTimeout(() => void load(controller.signal), RUNNING_POLL_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [running, revision, error, load]);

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

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Horizon</h1>
      <PageHeader
        breadcrumbs={[{ label: "Horizon", title: "Horizon" }]}
        actions={[{ type: "new", title: "New scan", onClick: () => setEditing("new") }]}
      />
      <TableToolbar items={TABS} active={tab} onChange={setTab} />
      {error && !scans ? (
        <TableEmptyState>
          <EmptyState
            tone="error"
            title="Unable to load Horizon"
            description={<span role="alert">{error}</span>}
            action={
              <PillButtonUI tone="black" size="sm" onClick={() => void load()}>
                Try again
              </PillButtonUI>
            }
          />
        </TableEmptyState>
      ) : scans?.length === 0 ? (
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
      ) : tab === "scans" ? (
        <HorizonScans
          scans={scans}
          inOrganization={orgId !== null}
          onOpen={setEditing}
          onChanged={changed}
          onRemoved={removed}
        />
      ) : (
        <HorizonFeed
          key={tab}
          workspace={workspace}
          view={tab}
          scans={scans}
          revision={revision}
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
