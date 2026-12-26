"use client";

import { useState } from "react";
import type { HorizonScan } from "@mike/contracts";
import { ConfirmPopup } from "@/app/components/popups/ConfirmPopup";
import { settleBulkRequests } from "@/app/lib/bulkRequests";
import { deleteHorizonScan, runHorizonScan, updateHorizonScan } from "@/app/lib/mikeApi";
import { notifyError, notifyPartialFailure } from "@/app/lib/userFacingError";
import { count } from "./horizonLabels";

/** What can be done to scans, from the list or a scan's own page. */
export function useHorizonScanActions({
  onChanged,
  onRemoved,
  onSettled,
}: {
  onChanged: (scan: HorizonScan) => void;
  onRemoved: (id: string) => void;
  /** Called with the scans an action failed for, or none. */
  onSettled?: (failed: HorizonScan[]) => void;
}) {
  const [deleting, setDeleting] = useState<HorizonScan[]>([]);
  const [busy, setBusy] = useState(false);

  async function apply<T>(
    scans: HorizonScan[],
    /** Names it for the failure notice, as in "pause the scan". */
    verb: string,
    done: string,
    request: (scan: HorizonScan) => Promise<T>,
    onDone: (scan: HorizonScan, result: T) => void,
  ) {
    const { succeeded, values, failed, firstError } = await settleBulkRequests(scans, request);
    succeeded.forEach((scan, index) => onDone(scan, values[index]!));
    onSettled?.(failed);
    const action = `${verb} the ${scans.length === 1 ? "scan" : "scans"}`;
    if (failed.length === scans.length && failed.length > 0) notifyError(firstError, { action });
    else if (failed.length > 0)
      notifyPartialFailure(
        `${failed.length} of ${scans.length} scans couldn't be ${done}: ${failed.map((scan) => scan.name).join(", ")}.`,
        { action, onRetry: () => void apply(failed, verb, done, request, onDone) },
      );
  }
  const changed = (_: HorizonScan, next: HorizonScan) => onChanged(next);

  async function remove(scans: HorizonScan[]) {
    setBusy(true);
    await apply(scans, "delete", "deleted", (scan) => deleteHorizonScan(scan.id), (scan) =>
      onRemoved(scan.id),
    );
    setBusy(false);
    setDeleting([]);
  }

  const one = deleting.length === 1 ? deleting[0] : null;
  const shared = deleting.some((scan) => scan.visibility === "organization");
  return {
    run: (scans: HorizonScan[]) =>
      void apply(scans, "run", "started", (scan) => runHorizonScan(scan.id), changed),
    setPaused: (scans: HorizonScan[], paused: boolean) =>
      void apply(
        scans,
        paused ? "pause" : "resume",
        paused ? "paused" : "resumed",
        (scan) => updateHorizonScan(scan.id, { status: paused ? "paused" : "active" }),
        changed,
      ),
    askToDelete: setDeleting,
    /** Rendered by the caller; asks before scans are deleted. */
    confirmation: (
      <ConfirmPopup
        open={deleting.length > 0}
        title={one ? "Delete this scan?" : `Delete ${count(deleting.length, "scan")}?`}
        message={`${one ? `“${one.name}” and every update it found are` : "They and every update they found are"} deleted${shared ? `${one ? "" : ", shared ones"} for everyone in the organization` : ""}. This can't be undone.`}
        confirmLabel={one ? "Delete scan" : "Delete scans"}
        confirmVariant="danger"
        confirmStatus={busy ? "loading" : "idle"}
        cancelLabel={one ? "Keep scan" : "Keep scans"}
        onCancel={() => {
          if (!busy) setDeleting([]);
        }}
        onConfirm={() => {
          if (deleting.length > 0 && !busy) void remove(deleting);
        }}
      />
    ),
  };
}

export type ScanActions = ReturnType<typeof useHorizonScanActions>;
