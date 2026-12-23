"use client";

import type { ReactNode } from "react";
import type { HorizonRelevance } from "@mike/contracts";
import { GlassCardUI, PillButtonUI } from "@mike/ui";
import { DetailColumns } from "@/app/components/shared/DetailColumns";
import { SkeletonLine, TableEmptyState } from "@/app/components/shared/TablePrimitive";
import { EmptyState } from "@/app/components/ui/empty-state";
import { RELEVANCE_DOT_CLASS, RELEVANCE_LABELS } from "./horizonLabels";

export const HORIZON_LINK_CLASS =
  "rounded text-blue-600 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40";

/** Facts side by side, wrapping to fit. */
export const HORIZON_FACT_ROW_CLASS =
  "grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-4 px-5 py-4";

/** One named fact about a scan or an update. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="mt-1 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="space-y-4 px-5 py-4">{children}</dl>;
}

/** One of an update's classifications, as a pill. */
export function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="inline-block max-w-full rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-700">
      {children}
    </span>
  );
}

/** One titled part of a page's card. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-gray-100 px-5 py-4 first:border-t-0">
      <h2 className="mb-1.5 text-sm font-medium text-gray-900">{title}</h2>
      <div className="text-sm leading-relaxed text-gray-700">{children}</div>
    </section>
  );
}

export function Relevance({ value }: { value: HorizonRelevance }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className={`h-2 w-2 shrink-0 rounded-full ${RELEVANCE_DOT_CLASS[value]}`}
      />
      {RELEVANCE_LABELS[value]}
    </span>
  );
}

/** Why a page can't be shown, with a retry when one could help. */
export function DetailProblem({
  noun,
  problem,
  onRetry,
}: {
  noun: "scan" | "update";
  problem: { missing: boolean; message: string };
  onRetry: () => void;
}) {
  return (
    <TableEmptyState>
      {problem.missing ? (
        <EmptyState
          title={noun === "scan" ? "Scan not found" : "Update not found"}
          description="It may have been deleted, or belong to a workspace you can't open."
        />
      ) : (
        <EmptyState
          tone="error"
          title={`Unable to load ${noun}`}
          description={<span role="alert">{problem.message}</span>}
          action={
            <PillButtonUI tone="black" size="sm" onClick={onRetry}>
              Try again
            </PillButtonUI>
          }
        />
      )}
    </TableEmptyState>
  );
}

/** Matches the loaded pages: a scan's one column, or an update beside its details. */
export function DetailSkeleton({ noun }: { noun: "scan" | "update" }) {
  const facts = (widths: string[]) =>
    widths.map((width, index) => (
      <div key={index} className="space-y-2">
        <SkeletonLine className="w-16" />
        <SkeletonLine className={width} />
      </div>
    ));
  return (
    <DetailColumns
      title={<SkeletonLine className="h-7 w-2/3 rounded-lg" />}
      details={
        noun === "update" ? (
          <div className="space-y-4 px-5 py-4" aria-hidden="true">
            {facts(["w-20", "w-24", "w-32", "w-28", "w-24", "w-36"])}
          </div>
        ) : undefined
      }
    >
      <span role="status" className="sr-only">
        Loading {noun}…
      </span>
      {noun === "scan" && (
        <div aria-hidden="true">
          <GlassCardUI>
            <div className={HORIZON_FACT_ROW_CLASS}>{facts(["w-20", "w-24", "w-32"])}</div>
          </GlassCardUI>
        </div>
      )}
      <div aria-hidden="true">
        <GlassCardUI>
          {["w-24", "w-28", "w-32"].map((width) => (
            <div
              key={width}
              className="space-y-2.5 border-t border-gray-100 px-5 py-4 first:border-t-0"
            >
              <SkeletonLine className={width} />
              <SkeletonLine className="w-full" />
              <SkeletonLine className="w-5/6" />
            </div>
          ))}
        </GlassCardUI>
      </div>
    </DetailColumns>
  );
}
