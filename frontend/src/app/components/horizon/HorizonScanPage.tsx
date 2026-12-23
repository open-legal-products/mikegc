"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Pause, Pencil, Play, Trash2 } from "lucide-react";
import type { HorizonScan, HorizonUpdate } from "@mike/contracts";
import { GlassCardUI, PillButtonUI } from "@mike/ui";
import { DetailColumns } from "@/app/components/shared/DetailColumns";
import { HeaderActionsMenu } from "@/app/components/shared/HeaderActionsMenu";
import { PageHeader } from "@/app/components/shared/PageHeader";
import { SkeletonLine } from "@/app/components/shared/TablePrimitive";
import { PERSONAL_WORKSPACE, useWorkspace } from "@/app/contexts/WorkspaceContext";
import { useItemWorkspace } from "@/app/hooks/useItemWorkspace";
import { getHorizonScan } from "@/app/lib/mikeApi";
import {
  DetailProblem,
  DetailSkeleton,
  Fact,
  Facts,
  Relevance,
  Section,
  Tag,
} from "./HorizonDetailParts";
import { HorizonScanModal } from "./HorizonScanModal";
import { HorizonSourcePill } from "./HorizonSourcePill";
import {
  FREQUENCY_LABELS,
  RUNNING_POLL_MS,
  formatHorizonDay,
  formatHorizonTime,
  isRunning,
  runProblem,
  scanStatus,
} from "./horizonLabels";
import { HORIZON_SCANS_PATH, horizonUpdateHref } from "./horizonRoutes";
import { useHorizonFeed } from "./useHorizonFeed";
import { useHorizonItem } from "./useHorizonItem";
import { useHorizonScanActions } from "./useHorizonScanActions";

/** One scan on a page of its own: what it watches, how it runs and what it found. */
export function HorizonScanPage({ scanId }: { scanId: string }) {
  const { accountId } = useWorkspace();
  return <ScanPage key={`${accountId}:${scanId}`} scanId={scanId} />;
}

function ScanPage({ scanId }: { scanId: string }) {
  const router = useRouter();
  const { activeOrganization } = useWorkspace();
  const [editing, setEditing] = useState(false);
  const read = useCallback((signal: AbortSignal) => getHorizonScan(scanId, signal), [scanId]);
  const { item: scan, setItem, problem, looks, reload } = useHorizonItem(
    read,
    "The scan couldn't be loaded. Try again.",
  );
  useItemWorkspace(scan?.id, scan?.org_id);
  const { run, setPaused, askToDelete, confirmation } = useHorizonScanActions({
    onChanged: setItem,
    onRemoved: () => router.push(HORIZON_SCANS_PATH),
  });

  // While a run is under way, its updates arrive one by one. `looks` restarts
  // the wait after each read, whether or not it worked.
  const running = !!scan && isRunning(scan);
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(reload, RUNNING_POLL_MS);
    return () => clearTimeout(timer);
  }, [running, looks, reload]);

  const paused = scan?.status === "paused";
  return (
    <div className="@container relative flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">{scan?.name ?? "Scan"}</h1>
      <PageHeader
        shrink
        breadcrumbs={[
          {
            label: "Horizon Scanning",
            title: "Horizon Scanning",
            onClick: () => router.push(HORIZON_SCANS_PATH),
          },
          scan
            ? { label: scan.name, title: scan.name }
            : { label: "Scan", loading: !problem, skeletonClassName: "w-40" },
        ]}
        actions={
          scan?.can_manage
            ? [
                !paused && {
                  title: "Run now",
                  label: "Run now",
                  icon: <Play aria-hidden="true" className="h-3.5 w-3.5" />,
                  disabled: running,
                  onClick: () => run([scan]),
                },
                {
                  title: "Edit scan",
                  icon: <Pencil aria-hidden="true" className="h-4 w-4" />,
                  onClick: () => setEditing(true),
                },
                {
                  type: "custom",
                  render: (
                    <HeaderActionsMenu
                      title="Scan actions"
                      items={[
                        {
                          label: paused ? "Resume" : "Pause",
                          icon: paused ? Play : Pause,
                          onSelect: () => setPaused([scan], !paused),
                        },
                        {
                          label: "Delete",
                          icon: Trash2,
                          variant: "danger",
                          onSelect: () => askToDelete([scan]),
                        },
                      ]}
                    />
                  ),
                },
              ]
            : undefined
        }
      />
      {scan ? (
        <DetailColumns details={<ScanFacts scan={scan} />}>
          <GlassCardUI>
            <Section title="What it watches for">
              <p className="whitespace-pre-wrap">{scan.intent}</p>
            </Section>
            <LastRun scan={scan} />
          </GlassCardUI>
          <ScanUpdates scan={scan} revision={looks} />
        </DetailColumns>
      ) : problem ? (
        <DetailProblem noun="scan" problem={problem} onRetry={reload} />
      ) : (
        <DetailSkeleton noun="scan" />
      )}
      {confirmation}
      {editing && scan && (
        <HorizonScanModal
          scan={scan}
          orgId={scan.org_id}
          organizationName={activeOrganization?.name ?? null}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            setItem(next);
            setEditing(false);
          }}
        />
      )}
    </div>
  );
}

function ScanFacts({ scan }: { scan: HorizonScan }) {
  const status = scanStatus(scan);
  return (
    <Facts>
      <Fact label="Status">
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`}
          />
          {status.label}
        </span>
      </Fact>
      <Fact label="Runs">
        {FREQUENCY_LABELS[scan.frequency]}
        {scan.status !== "paused" && (
          <span className="block text-xs text-gray-500">
            Next: {formatHorizonTime(scan.next_run_at)}
          </span>
        )}
      </Fact>
      {scan.jurisdictions.length > 0 && (
        <Fact label="Jurisdictions">{scan.jurisdictions.join(", ")}</Fact>
      )}
      {scan.topics.length > 0 && <Fact label="Topics">{scan.topics.join(", ")}</Fact>}
      {scan.industries.length > 0 && (
        <Fact label="Industries">{scan.industries.join(", ")}</Fact>
      )}
      <Fact label="Sources">
        <ul className="flex flex-wrap gap-1.5">
          {scan.sources.map((source) => (
            <li key={source.url} className="max-w-full">
              <HorizonSourcePill source={source} />
            </li>
          ))}
          {scan.search_web && (
            <li>
              <Tag>Web search</Tag>
            </li>
          )}
        </ul>
      </Fact>
      {scan.org_id && (
        <Fact label="Access">
          {scan.visibility === "organization" ? "Public" : "Private"}
        </Fact>
      )}
    </Facts>
  );
}

/** What the last run did, and anything that needs the person's attention. */
function LastRun({ scan }: { scan: HorizonScan }) {
  const problem = runProblem(scan);
  const run = scan.last_run;
  if (!scan.last_run_at) return null;
  return (
    <Section title="Last run">
      <p>
        {formatHorizonTime(scan.last_run_at)}
        {run &&
          `: ${run.checked} new ${run.checked === 1 ? "page" : "pages"} checked, ${run.added} ${run.added === 1 ? "update" : "updates"} added`}
        .
      </p>
      {problem && <p className="mt-1 text-red-600">{problem}</p>}
      {run && !problem && run.failed_sources.length > 0 && (
        <p className="mt-1 text-amber-700">
          Couldn&apos;t read: {run.failed_sources.join(", ")}.
        </p>
      )}
      {run && !problem && run.web_search === "failed" && (
        <p className="mt-1 text-amber-700">The web search didn&apos;t complete.</p>
      )}
      {run && !problem && scan.search_web && run.web_search === "off" && (
        <p className="mt-1 text-amber-700">
          The web wasn&apos;t searched: web search is off in Settings for the model this
          scan uses.
        </p>
      )}
    </Section>
  );
}

function ScanUpdates({ scan, revision }: { scan: HorizonScan; revision: number }) {
  const { rows, error, retry, hasMore, loadingMore, loadMoreError, loadMore } = useHorizonFeed(
    // The scan's own workspace, which a link may open from another one.
    scan.org_id ?? PERSONAL_WORKSPACE,
    { view: "inbox", sort: "newest", scan: scan.id },
    revision,
  );
  return (
    <GlassCardUI>
      <section aria-labelledby="scan-updates">
        <h2 id="scan-updates" className="px-5 pb-2 pt-4 text-sm font-medium text-gray-900">
          Updates
        </h2>
        {error ? (
          <div className="space-y-3 px-5 pb-4">
            <p role="alert" className="text-sm text-red-600">
              {error}
            </p>
            <PillButtonUI tone="black" size="sm" onClick={retry}>
              Try again
            </PillButtonUI>
          </div>
        ) : rows === null ? (
          <div role="status" className="space-y-4 px-5 pb-5 pt-1">
            <span className="sr-only">Loading updates…</span>
            {["w-3/4", "w-2/3", "w-5/6"].map((width) => (
              <div key={width} className="space-y-2">
                <SkeletonLine className={`h-3.5 ${width}`} />
                <SkeletonLine className="w-1/2" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 pb-4 text-sm text-gray-500">
            {isRunning(scan)
              ? "Updates appear here as they are found. This can take a few minutes."
              : "This scan hasn't found anything yet."}
          </p>
        ) : (
          <ul>
            {rows.map((update) => (
              <UpdateItem key={update.id} update={update} />
            ))}
          </ul>
        )}
        {hasMore && rows && (
          <div className="border-t border-gray-100 px-5 py-3">
            {loadMoreError && (
              <p role="alert" className="mb-2 text-xs text-red-600">
                More updates couldn&apos;t be loaded.
              </p>
            )}
            <PillButtonUI
              tone="white"
              size="sm"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </PillButtonUI>
          </div>
        )}
      </section>
    </GlassCardUI>
  );
}

function UpdateItem({ update }: { update: HorizonUpdate }) {
  return (
    <li className="border-t border-gray-100">
      <Link
        href={horizonUpdateHref(update.id)}
        className="block px-5 py-3 transition-colors hover:bg-app-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500/40"
      >
        <span className="flex items-baseline gap-2">
          {!update.read_at && (
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 -translate-y-0.5 rounded-full bg-blue-600"
            />
          )}
          <span
            className={`min-w-0 text-sm text-gray-900 ${update.read_at ? "" : "font-medium"}`}
          >
            {!update.read_at && <span className="sr-only">Unread: </span>}
            {update.title}
          </span>
        </span>
        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500">
          <Relevance value={update.relevance} />
          {update.jurisdiction && <span>{update.jurisdiction}</span>}
          <span>
            {update.published_on ? formatHorizonDay(update.published_on) : "Not dated"}
          </span>
        </span>
      </Link>
    </li>
  );
}
