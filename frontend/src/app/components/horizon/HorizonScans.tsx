"use client";

import { useState } from "react";
import type { HorizonScan } from "@mike/contracts";
import { DropdownItem, DropdownSeparator } from "@mike/ui";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { RowActions } from "@/app/components/shared/RowActions";
import {
  SkeletonLine,
  TableBody,
  TableCell,
  TableHeaderCell,
  TableHeaderRow,
  TableRow,
  TableScrollArea,
  TableStickyCell,
} from "@/app/components/shared/TablePrimitive";
import { deleteHorizonScan, runHorizonScan, updateHorizonScan } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import {
  FREQUENCY_LABELS,
  formatHorizonTime,
  isRunning,
  scanStatus,
} from "./horizonLabels";

/** The workspace's scans: what each is doing, and when it runs. */
export function HorizonScans({
  scans,
  inOrganization,
  onOpen,
  onChanged,
  onRemoved,
}: {
  /** Null until the first read. */
  scans: HorizonScan[] | null;
  inOrganization: boolean;
  onOpen: (scan: HorizonScan) => void;
  onChanged: (scan: HorizonScan) => void;
  onRemoved: (id: string) => void;
}) {
  const [deleting, setDeleting] = useState<HorizonScan | null>(null);
  const [busy, setBusy] = useState(false);

  async function apply(action: string, change: () => Promise<HorizonScan>) {
    try {
      onChanged(await change());
    } catch (error) {
      notifyError(error, { action });
    }
  }
  async function remove(scan: HorizonScan) {
    setBusy(true);
    try {
      await deleteHorizonScan(scan.id);
      onRemoved(scan.id);
      setDeleting(null);
    } catch (error) {
      notifyError(error, { action: "delete the scan" });
    } finally {
      setBusy(false);
    }
  }

  const renderActions = (scan: HorizonScan, close: () => void) => {
    const paused = scan.status === "paused";
    return (
      <>
        <DropdownItem
          onSelect={() => {
            close();
            onOpen(scan);
          }}
        >
          {scan.can_manage ? "Edit" : "View"}
        </DropdownItem>
        {scan.can_manage && !paused && (
          <DropdownItem
            disabled={isRunning(scan)}
            onSelect={() => {
              close();
              void apply("run the scan", () => runHorizonScan(scan.id));
            }}
          >
            Run now
          </DropdownItem>
        )}
        {scan.can_manage && (
          <DropdownItem
            onSelect={() => {
              close();
              void apply(paused ? "resume the scan" : "pause the scan", () =>
                updateHorizonScan(scan.id, { status: paused ? "active" : "paused" }),
              );
            }}
          >
            {paused ? "Resume" : "Pause"}
          </DropdownItem>
        )}
        {scan.can_manage && (
          <>
            <DropdownSeparator />
            <DropdownItem
              variant="destructive"
              onSelect={() => {
                close();
                setDeleting(scan);
              }}
            >
              Delete
            </DropdownItem>
          </>
        )}
      </>
    );
  };

  return (
    <>
      <TableScrollArea
        header={
          <TableHeaderRow>
            <TableStickyCell header>Scan</TableStickyCell>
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
        ) : (
          <TableBody>
            {scans.map((scan) => {
              const status = scanStatus(scan);
              return (
                <TableRow
                  key={scan.id}
                  rightClickDropdown={(close) => renderActions(scan, close)}
                  onClick={() => onOpen(scan)}
                >
                  <TableStickyCell>
                    <button
                      type="button"
                      title={scan.name}
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(scan);
                      }}
                      className="min-w-0 flex-1 truncate rounded text-left text-xs text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                    >
                      {scan.name}
                    </button>
                  </TableStickyCell>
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
      <ConfirmPopup
        open={!!deleting}
        title="Delete this scan?"
        message={`“${deleting?.name ?? ""}” and every update it found are deleted${deleting?.visibility === "organization" ? " for everyone in the organization" : ""}. This can't be undone.`}
        confirmLabel="Delete scan"
        confirmVariant="danger"
        confirmStatus={busy ? "loading" : "idle"}
        cancelLabel="Keep scan"
        onCancel={() => {
          if (!busy) setDeleting(null);
        }}
        onConfirm={() => {
          if (deleting && !busy) void remove(deleting);
        }}
      />
    </>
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
            <SkeletonLine className={`h-3.5 max-w-full ${width}`} />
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
