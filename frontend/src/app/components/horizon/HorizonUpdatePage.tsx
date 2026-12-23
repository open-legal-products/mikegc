"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bookmark, ChevronDown, Mail, MailOpen, PenLine, Users } from "lucide-react";
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  GlassCardUI,
  HeaderButtonUI,
  TextButtonUI,
} from "@mike/ui";
import { DetailColumns } from "@/app/components/shared/DetailColumns";
import { PageHeader } from "@/app/components/shared/PageHeader";
import { useWorkspace } from "@/app/contexts/WorkspaceContext";
import { useItemWorkspace } from "@/app/hooks/useItemWorkspace";
import { assistantPathWithHorizon, type HorizonDraft } from "@/app/lib/assistantHorizonLink";
import { getHorizonScan, getHorizonUpdate, markHorizonUpdate } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import {
  DetailProblem,
  DetailSkeleton,
  Fact,
  Facts,
  HORIZON_LINK_CLASS,
  Relevance,
  Section,
  Tag,
} from "./HorizonDetailParts";
import {
  KIND_LABELS,
  formatHorizonDay,
  formatHorizonTime,
  markAction,
  type UpdateMark,
} from "./horizonLabels";
import { HORIZON_PATH, horizonScanHref } from "./horizonRoutes";
import { HorizonShareModal } from "./HorizonShareModal";
import { HorizonSourcePill } from "./HorizonSourcePill";
import { createRequestQueue } from "./requestQueue";
import { useHorizonItem } from "./useHorizonItem";

/** One development on a page of its own: what happened, why it matters, and the source. */
export function HorizonUpdatePage({ updateId }: { updateId: string }) {
  const { accountId } = useWorkspace();
  return <UpdatePage key={`${accountId}:${updateId}`} updateId={updateId} />;
}

function UpdatePage({ updateId }: { updateId: string }) {
  const router = useRouter();
  const read = useCallback(
    async (signal: AbortSignal) => {
      const update = await getHorizonUpdate(updateId, signal);
      // Someone it was shared with has the update alone.
      const scan = update.scan_id ? await getHorizonScan(update.scan_id, signal) : null;
      return { update, scan };
    },
    [updateId],
  );
  const { item, setItem, problem, reload } = useHorizonItem(
    read,
    "The update couldn't be loaded. Try again.",
  );
  const { update, scan } = item ?? {};
  useItemWorkspace(update?.id, update?.org_id);
  const [sharing, setSharing] = useState(false);

  /**
   * Change one mark, leaving any other changed meanwhile as it is. In turn, so
   * that the last one asked for is the one that lasts.
   */
  const [marks] = useState(createRequestQueue);
  const mark = useCallback(
    async (state: UpdateMark) => {
      const next = await marks.run(() => markHorizonUpdate(updateId, state));
      setItem(
        (current) =>
          current && {
            ...current,
            update: {
              ...current.update,
              ...(state.read !== undefined && { read_at: next.read_at }),
              ...(state.saved !== undefined && { saved_at: next.saved_at }),
              ...(state.dismissed !== undefined && { dismissed_at: next.dismissed_at }),
            },
          },
      );
    },
    [marks, updateId, setItem],
  );
  const change = (state: UpdateMark) =>
    void mark(state).catch((error) => notifyError(error, { action: markAction(state) }));

  // Opening it reads it, once: marking it unread afterwards has to last.
  const opened = useRef(false);
  const unread = !!update && !update.read_at;
  useEffect(() => {
    if (!update || opened.current) return;
    opened.current = true;
    // Nobody asked for this, so a failure only leaves the update unread.
    if (unread) void mark({ read: true }).catch(() => {});
  }, [update, unread, mark]);

  const draft = (kind: HorizonDraft) => {
    if (update) router.push(assistantPathWithHorizon(update, kind));
  };
  const saved = !!update?.saved_at;
  const dismissed = !!update?.dismissed_at;

  return (
    <div className="@container relative flex min-h-0 flex-1 flex-col">
      <PageHeader
        shrink
        breadcrumbs={[
          {
            label: "Horizon Scanning",
            title: "Horizon Scanning",
            onClick: () => router.push(HORIZON_PATH),
          },
          { label: "Update", title: "Update" },
        ]}
        actionGroups={
          update && [
            [
              {
                type: "custom",
                render: (
                  <Dropdown>
                    <DropdownTrigger asChild>
                      {/* Narrow headers show a button's icons alone. */}
                      <HeaderButtonUI aria-label="Draft" title="Draft">
                        <PenLine aria-hidden="true" className="h-3.5 w-3.5" />
                        Draft
                        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 max-md:hidden" />
                      </HeaderButtonUI>
                    </DropdownTrigger>
                    <DropdownContent align="end">
                      <DropdownItem onSelect={() => draft("client_alert")}>
                        Client alert
                      </DropdownItem>
                      <DropdownItem onSelect={() => draft("internal_update")}>
                        Internal update
                      </DropdownItem>
                    </DropdownContent>
                  </Dropdown>
                ),
              },
            ],
            [
              {
                title: "Share",
                label: "Share",
                icon: <Users aria-hidden="true" className="h-3.5 w-3.5" />,
                onClick: () => setSharing(true),
              },
              {
                title: dismissed ? "Move back to updates" : "Dismiss",
                label: dismissed ? "Move back to updates" : "Dismiss",
                onClick: () => change({ dismissed: !dismissed }),
              },
            ],
          ]
        }
      />
      {update ? (
        <DetailColumns
          title={
            <h1 className="font-serif text-2xl text-gray-900">{update.title}</h1>
          }
          details={
            <>
              <div className="flex flex-col items-start gap-2.5 border-b border-gray-100 px-3 py-4">
                <TextButtonUI size="sm" onClick={() => change({ saved: !saved })}>
                  <Bookmark
                    aria-hidden="true"
                    className={`h-4 w-4 ${saved ? "fill-current" : ""}`}
                  />
                  {saved ? "Remove from saved" : "Save"}
                </TextButtonUI>
                <TextButtonUI size="sm" onClick={() => change({ read: unread })}>
                  {unread ? (
                    <MailOpen aria-hidden="true" className="h-4 w-4" />
                  ) : (
                    <Mail aria-hidden="true" className="h-4 w-4" />
                  )}
                  {unread ? "Mark as read" : "Mark as unread"}
                </TextButtonUI>
              </div>
              <Facts>
                <Fact label="Relevance">
                  <Relevance value={update.relevance} />
                </Fact>
                <Fact label="Type">
                  <Tag>{KIND_LABELS[update.kind]}</Tag>
                </Fact>
                {update.jurisdiction && (
                  <Fact label="Jurisdiction">
                    <Tag>{update.jurisdiction}</Tag>
                  </Fact>
                )}
                {update.topic && (
                  <Fact label="Topic">
                    <Tag>{update.topic}</Tag>
                  </Fact>
                )}
                <Fact label="Published">
                  {update.published_on ? formatHorizonDay(update.published_on) : "No date given"}
                </Fact>
                {scan && (
                  <Fact label="Found by">
                    <Link href={horizonScanHref(scan.id)} className={HORIZON_LINK_CLASS}>
                      {scan.name}
                    </Link>
                  </Fact>
                )}
                {update.shared_by && <Fact label="Shared by">{update.shared_by}</Fact>}
                <Fact label="Found">{formatHorizonTime(update.created_at)}</Fact>
              </Facts>
            </>
          }
        >
          <GlassCardUI>
            <Section title="Source">
              <HorizonSourcePill source={{ name: update.source_name, url: update.url }} />
              {update.basis === "excerpt" && (
                <p className="mt-2 text-xs text-amber-700">
                  The page couldn&apos;t be read, so this rests on its headline or listing
                  alone. Check the source.
                </p>
              )}
            </Section>
            <Section title="What changed">{update.summary}</Section>
            {update.impact && <Section title="Who it affects">{update.impact}</Section>}
          </GlassCardUI>
        </DetailColumns>
      ) : problem ? (
        <DetailProblem noun="update" problem={problem} onRetry={reload} />
      ) : (
        <DetailSkeleton noun="update" />
      )}
      {sharing && update && (
        <HorizonShareModal update={update} scan={scan ?? null} onClose={() => setSharing(false)} />
      )}
    </div>
  );
}
