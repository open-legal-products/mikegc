"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { HorizonScan } from "@mike/contracts";
import { RowActions } from "@/app/components/shared/RowActions";
import {
  SkeletonCheckbox,
  SkeletonLine,
  TableBody,
  TableCell,
  TableEmptyState,
  TableHeaderCell,
  TableHeaderRow,
  TablePrimaryCell,
  TableRow,
  TableScrollArea,
  TableStickyCell,
} from "@/app/components/shared/TablePrimitive";
import { ScanMenuItems } from "./HorizonMenuItems";
import { SelectAll } from "./SelectAll";
import {
  FREQUENCY_LABELS,
  formatHorizonTime,
  scanStatus,
} from "./horizonLabels";
import { horizonScanHref } from "./horizonRoutes";
import type { ScanActions } from "./useHorizonScanActions";
import type { RowSelection } from "./useRowSelection";

/** The workspace's scans: what each is doing, and when it runs. */
export function HorizonScans({
  scans,
  inOrganization,
  selection,
  actions,
  onEdit,
}: {
  /** Those the search finds, or null until the first read. */
  scans: HorizonScan[] | null;
  inOrganization: boolean;
  selection: RowSelection<HorizonScan>;
  actions: ScanActions;
  onEdit: (scan: HorizonScan) => void;
}) {
  const router = useRouter();
  const open = (scan: HorizonScan) => router.push(horizonScanHref(scan.id));
  const renderActions = (scan: HorizonScan, close: () => void) => (
    <ScanMenuItems
      scans={selection.targets(scan)}
      actions={actions}
      onEdit={onEdit}
      close={close}
      onDeselect={selection.has(scan) ? () => selection.keep([]) : undefined}
    />
  );

  return (
    <TableScrollArea
      header={
        <TableHeaderRow>
          <TableStickyCell header>
            <SelectAll
              label="Select all scans"
              selection={selection}
              loading={scans === null}
              empty={!scans?.length}
            />
            Scan
          </TableStickyCell>
          <TableHeaderCell className="ml-auto w-36">Status</TableHeaderCell>
          <TableHeaderCell className="w-28">Runs</TableHeaderCell>
          <TableHeaderCell className="w-36">Last run</TableHeaderCell>
          <TableHeaderCell className="w-36">Next run</TableHeaderCell>
          {inOrganization && <TableHeaderCell className="w-24">Access</TableHeaderCell>}
          <TableHeaderCell className="w-8" />
        </TableHeaderRow>
      }
    >
      {scans === null ? (
        <LoadingRows inOrganization={inOrganization} />
      ) : scans.length === 0 ? (
        <TableEmptyState>
          <p className="text-sm text-gray-400">No scans found</p>
        </TableEmptyState>
      ) : (
        <TableBody>
          {scans.map((scan) => {
            const status = scanStatus(scan);
            return (
              <TableRow
                key={scan.id}
                selected={selection.has(scan)}
                rightClickDropdown={(close) => renderActions(scan, close)}
                onClick={() => open(scan)}
              >
                <TablePrimaryCell
                  selected={selection.has(scan)}
                  checkboxTitle={`Select ${scan.name}`}
                  onSelectionChange={() => selection.toggle(scan)}
                >
                  <Link
                    href={horizonScanHref(scan.id)}
                    title={scan.name}
                    onClick={(event) => event.stopPropagation()}
                    className="min-w-0 flex-1 truncate rounded text-left text-xs text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                  >
                    {scan.name}
                  </Link>
                </TablePrimaryCell>
                <TableCell className="ml-auto w-36">
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`}
                    />
                    {status.label}
                  </span>
                </TableCell>
                <TableCell className="w-28">{FREQUENCY_LABELS[scan.frequency]}</TableCell>
                <TableCell className="w-36">
                  {scan.last_run_at ? (
                    formatHorizonTime(scan.last_run_at)
                  ) : (
                    <span className="text-gray-400">Not yet</span>
                  )}
                </TableCell>
                <TableCell className="w-36">
                  {scan.status === "paused" ? (
                    <span className="text-gray-400">None</span>
                  ) : (
                    formatHorizonTime(scan.next_run_at)
                  )}
                </TableCell>
                {inOrganization && (
                  <TableCell className="w-24">
                    {scan.visibility === "organization" ? "Public" : "Private"}
                  </TableCell>
                )}
                <div
                  className="flex w-8 shrink-0 justify-end"
                  onClick={(event) => event.stopPropagation()}
                >
                  <RowActions
                    ariaLabel={`Actions for ${scan.name}`}
                    renderItems={(close) => renderActions(scan, close)}
                  />
                </div>
              </TableRow>
            );
          })}
        </TableBody>
      )}
    </TableScrollArea>
  );
}

function LoadingRows({ inOrganization }: { inOrganization: boolean }) {
  return (
    <TableBody>
      <span role="status" className="sr-only">
        Loading scans…
      </span>
      {["w-44", "w-36", "w-52"].map((width) => (
        <TableRow key={width} interactive={false}>
          <TableStickyCell hover={false}>
            <div className="flex min-w-0 items-center">
              <SkeletonCheckbox />
              <SkeletonLine className={`h-3.5 max-w-full ${width}`} />
            </div>
          </TableStickyCell>
          <TableCell className="ml-auto w-36">
            <SkeletonLine className="w-16" />
          </TableCell>
          <TableCell className="w-28">
            <SkeletonLine className="w-16" />
          </TableCell>
          <TableCell className="w-36">
            <SkeletonLine className="w-24" />
          </TableCell>
          <TableCell className="w-36">
            <SkeletonLine className="w-24" />
          </TableCell>
          {inOrganization && (
            <TableCell className="w-24">
              <SkeletonLine className="w-12" />
            </TableCell>
          )}
          <TableCell className="w-8" />
        </TableRow>
      ))}
    </TableBody>
  );
}
