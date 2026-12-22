"use client";

import type { ReactNode } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import type { HorizonUpdate } from "@mike/contracts";
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
  PillButtonUI,
} from "@mike/ui";
import { Modal } from "@/app/components/modals/Modal";
import type { HorizonDraft } from "@/app/lib/assistantHorizonLink";
import {
  KIND_LABELS,
  RELEVANCE_DOT_CLASS,
  RELEVANCE_LABELS,
  formatHorizonDay,
  type UpdateMark,
} from "./horizonLabels";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 text-sm font-medium text-gray-900">{title}</h3>
      <div className="text-sm leading-relaxed text-gray-700 [overflow-wrap:anywhere]">
        {children}
      </div>
    </section>
  );
}

/** One development: what happened, why it matters here, and where it says so. */
export function HorizonUpdateModal({
  update,
  scanName,
  onMark,
  onDraft,
  onClose,
}: {
  update: HorizonUpdate;
  scanName: string | null;
  /** Resolves false when the change couldn't be made; the caller has said why. */
  onMark: (state: UpdateMark) => Promise<boolean>;
  onDraft: (draft: HorizonDraft) => void;
  onClose: () => void;
}) {
  const facts = [
    KIND_LABELS[update.kind],
    update.jurisdiction,
    update.topic,
    update.published_on
      ? `Published ${formatHorizonDay(update.published_on)}`
      : "No publication date given",
  ].filter(Boolean);
  return (
    <Modal
      open
      onClose={onClose}
      breadcrumbs={["Horizon", scanName ?? "Update"]}
      footerLeading={
        <div className="flex flex-wrap items-center gap-2">
          <Dropdown>
            <DropdownTrigger asChild>
              <PillButtonUI type="button" tone="white">
                Draft
                <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
              </PillButtonUI>
            </DropdownTrigger>
            <DropdownContent align="start">
              <DropdownItem onSelect={() => onDraft("client_alert")}>
                Client alert
              </DropdownItem>
              <DropdownItem onSelect={() => onDraft("internal_update")}>
                Internal update
              </DropdownItem>
            </DropdownContent>
          </Dropdown>
          <PillButtonUI
            type="button"
            tone="white"
            onClick={() =>
              void onMark({ dismissed: !update.dismissed_at }).then((done) => {
                if (done) onClose();
              })
            }
          >
            {update.dismissed_at ? "Move back to updates" : "Dismiss"}
          </PillButtonUI>
        </div>
      }
      primaryAction={{
        label: update.saved_at ? "Remove from saved" : "Save",
        onClick: () => void onMark({ saved: !update.saved_at }),
      }}
      cancelAction={false}
    >
      <article
        data-modal-scroll="vertical"
        className="min-h-0 flex-1 space-y-5 overflow-y-auto pb-4"
      >
        <header className="space-y-2">
          <h2 className="font-serif text-2xl text-gray-900 [overflow-wrap:anywhere]">
            {update.title}
          </h2>
          <p className="text-xs text-gray-500 [overflow-wrap:anywhere]">
            {facts.join(" · ")}
          </p>
          <a
            href={update.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex max-w-full items-center gap-1.5 rounded text-sm text-blue-600 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              Read it at {update.source_name}
            </span>
            <ExternalLink aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          </a>
          {update.basis === "excerpt" && (
            <p className="text-xs text-amber-700">
              The page couldn&apos;t be read, so this rests on its headline or listing
              alone. Check the source.
            </p>
          )}
        </header>
        <Section title="What changed">{update.summary}</Section>
        {update.impact && <Section title="Who it affects">{update.impact}</Section>}
        {update.key_date && (
          <Section title="Key date">
            {formatHorizonDay(update.key_date)}
            {update.key_date_label && `: ${update.key_date_label}`}
          </Section>
        )}
        <Section title="Relevance to this scan">
          <span className="mr-2 inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${RELEVANCE_DOT_CLASS[update.relevance]}`}
            />
            {RELEVANCE_LABELS[update.relevance]}.
          </span>
          {update.relevance_reason}
        </Section>
        {update.quote && (
          <Section title="From the source">
            <blockquote className="font-serif">“{update.quote}”</blockquote>
          </Section>
        )}
        <p className="text-xs text-gray-400">
          Written by AI from the source page. Check the source before relying on it.
        </p>
      </article>
    </Modal>
  );
}
