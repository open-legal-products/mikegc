"use client";

import { useCallback, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Pause, Play, Trash2, Undo2 } from "lucide-react";
import type { HorizonScan, HorizonUpdate } from "@mike/contracts";
import { GlassCardUI, PillButtonUI } from "@mike/ui";
import { AccessVisibilityField } from "@/app/components/modals/AccessVisibilityField";
import { DetailColumns } from "@/app/components/shared/DetailColumns";
import { HeaderActionsMenu } from "@/app/components/shared/HeaderActionsMenu";
import { PageHeader, type PageHeaderAction } from "@/app/components/shared/PageHeader";
import { SkeletonLine } from "@/app/components/shared/TablePrimitive";
import { PERSONAL_WORKSPACE, useWorkspace } from "@/app/contexts/WorkspaceContext";
import { mayNavigate, pushWithDraftGuard } from "@/app/hooks/navigationGuard";
import { useItemWorkspace } from "@/app/hooks/useItemWorkspace";
import { getHorizonScan } from "@/app/lib/mikeApi";
import {
  DetailProblem,
  DetailSkeleton,
  Fact,
  Facts,
  HORIZON_FACT_ROW_CLASS,
  Relevance,
  Section,
  Tag,
} from "./HorizonDetailParts";
import { HorizonScanFields } from "./HorizonScanFields";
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
import { useHorizonScanDraft } from "./useHorizonScanDraft";

/** One scan on a page of its own: its settings, changed in place, and what it found. */
export function HorizonScanPage({ scanId }: { scanId: string }) {
  const { accountId } = useWorkspace();
  return <ScanPage key={`${accountId}:${scanId}`} scanId={scanId} />;
}

function ScanPage({ scanId }: { scanId: string }) {
  const router = useRouter();
  const { activeOrganization } = useWorkspace();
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
  const { value, change, discard, save, dirty, saving } = useHorizonScanDraft(scan, (next) => {
    setItem(next);
    // Drops a read under way, which would bring the old settings back.
    reload();
  });

  // While a run is under way, its updates arrive one by one. `looks` restarts
  // the wait after each read, whether or not it worked.
  const running = !!scan && isRunning(scan);
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(reload, RUNNING_POLL_MS);
    return () => clearTimeout(timer);
  }, [running, looks, reload]);

  // Shown instead of the scan's own actions, so a run can't start on the
  // settings as they were before the change on screen.
  const draftActions: PageHeaderAction[] = [
    {
      title: "Discard changes",
      label: "Discard",
      icon: <Undo2 aria-hidden="true" className="h-3.5 w-3.5" />,
      disabled: saving,
      onClick: discard,
    },
    {
      title: "Save changes",
      label: saving ? "Saving…" : "Save",
      icon: <Check aria-hidden="true" className="h-3.5 w-3.5" />,
      disabled: saving,
      onClick: () => void save(),
    },
  ];
  const scanActions = (scan: HorizonScan) => {
    const paused = scan.status === "paused";
    return [
      !paused && {
        title: "Run now",
        label: "Run now",
        icon: <Play aria-hidden="true" className="h-3.5 w-3.5" />,
        disabled: running,
        onClick: () => run([scan]),
      },
      {
        type: "custom" as const,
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
    ];
  };

  return (
    <div className="@container relative flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">{scan?.name ?? "Scan"}</h1>
      <PageHeader
        shrink
        breadcrumbs={[
          {
            label: "Horizon Scanning",
            title: "Horizon Scanning",
            onClick: () => pushWithDraftGuard(router, HORIZON_SCANS_PATH),
          },
          { label: "Scan", title: "Scan" },
        ]}
        actions={dirty ? draftActions : scan?.can_manage ? scanActions(scan) : undefined}
      />
      {scan && value ? (
        <DetailColumns
          title={
            scan.can_manage ? (
              <textarea
                aria-label="Scan name"
                rows={1}
                value={value.name}
                maxLength={120}
                placeholder="Add scan name"
                // Disabling it would take the focus from someone who saved with Enter.
                readOnly={saving}
                onChange={(event) =>
                  change({ name: event.target.value.replace(/\s*\n\s*/g, " ") })
                }
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  void save();
                }}
                className="keyboard-focus-ring block w-full min-w-0 resize-none rounded-md bg-transparent font-serif text-2xl text-gray-900 outline-none transition-colors [field-sizing:content] placeholder:text-gray-300 hover:bg-app-surface-hover focus-visible:ring-2 focus-visible:ring-blue-500/40"
              />
            ) : (
              <p className="font-serif text-2xl text-gray-900">{scan.name}</p>
            )
          }
        >
          <GlassCardUI>
            <ScanActivity scan={scan} />
          </GlassCardUI>
          <GlassCardUI>
            {scan.can_manage ? (
              <div role="group" aria-label="Scan settings" className="space-y-6 px-5 py-4">
                <HorizonScanFields flat value={value} disabled={saving} onChange={change} />
                {scan.org_id && (
                  <AccessVisibilityField
                    visibility={value.visibility}
                    onChange={(visibility) => change({ visibility })}
                    organizationName={activeOrganization?.name ?? null}
                    resourceNoun="scan"
                    // Only its creator decides who sees it.
                    disabled={saving || !scan.is_creator}
                  />
                )}
              </div>
            ) : (
              <>
                <Section title="What it watches for">
                  <p className="whitespace-pre-wrap">{scan.intent}</p>
                </Section>
                <Facts>
                  <ReadOnlySettings scan={scan} />
                </Facts>
              </>
            )}
          </GlassCardUI>
          <ScanUpdates scan={scan} revision={looks} />
        </DetailColumns>
      ) : problem ? (
        <DetailProblem noun="scan" problem={problem} onRetry={reload} />
      ) : (
        <DetailSkeleton noun="scan" />
      )}
      {confirmation}
    </div>
  );
}

/** What the scan is doing: its status, and its next and last runs. */
function ScanActivity({ scan }: { scan: HorizonScan }) {
  const status = scanStatus(scan);
  return (
    <dl className={HORIZON_FACT_ROW_CLASS}>
      <Fact label="Status">
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`}
          />
          {status.label}
        </span>
      </Fact>
      {scan.status !== "paused" && (
        <Fact label="Next run">{formatHorizonTime(scan.next_run_at)}</Fact>
      )}
      {scan.last_run_at && <LastRun scan={scan} at={scan.last_run_at} />}
    </dl>
  );
}

/** The settings as text, for someone who can't change them. */
function ReadOnlySettings({ scan }: { scan: HorizonScan }) {
  return (
    <>
      <Fact label="Runs">{FREQUENCY_LABELS[scan.frequency]}</Fact>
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
    </>
  );
}

/** What the last run did, and anything that needs the person's attention. */
function LastRun({ scan, at }: { scan: HorizonScan; at: string }) {
  const problem = runProblem(scan);
  const run = scan.last_run;
  return (
    <Fact label="Last run">
      {formatHorizonTime(at)}
      {run && (
        <span className="mt-1 block text-xs text-gray-500">
          {`${run.checked} new ${run.checked === 1 ? "page" : "pages"} checked, ${run.added} ${run.added === 1 ? "update" : "updates"} added`}
        </span>
      )}
      {problem && <span className="mt-1 block text-xs text-red-600">{problem}</span>}
      {run && !problem && run.failed_sources.length > 0 && (
        <span className="mt-1 block text-xs text-amber-700">
          Couldn&apos;t read: {run.failed_sources.join(", ")}.
        </span>
      )}
      {run && !problem && run.web_search === "failed" && (
        <span className="mt-1 block text-xs text-amber-700">
          The web search didn&apos;t complete.
        </span>
      )}
      {run && !problem && scan.search_web && run.web_search === "off" && (
        <span className="mt-1 block text-xs text-amber-700">
          The web wasn&apos;t searched: web search is off in Settings for the model this scan
          uses.
        </span>
      )}
    </Fact>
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
        onNavigate={(event) => {
          if (!mayNavigate()) event.preventDefault();
        }}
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
