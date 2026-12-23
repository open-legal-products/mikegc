import { useState } from "react";
import type { HorizonScan, HorizonScanInput } from "@mike/contracts";
import { useUnsavedGuard } from "@/app/hooks/navigationGuard";
import { updateHorizonScan } from "@/app/lib/mikeApi";
import { notifyError, notifyInfo } from "@/app/lib/userFacingError";
import { nothingToWatch } from "./HorizonScanFields";

export type HorizonScanSettings = HorizonScanInput & Pick<HorizonScan, "visibility">;

const KEYS = [
  "name",
  "intent",
  "jurisdictions",
  "topics",
  "industries",
  "sources",
  "search_web",
  "frequency",
  "visibility",
] as const satisfies readonly (keyof HorizonScanSettings)[];

/** What was changed, leaving out anything put back as it was. */
function changesOf(scan: HorizonScan, draft: Partial<HorizonScanSettings>) {
  const changes: Partial<HorizonScanSettings> = { ...draft };
  if (changes.name !== undefined) changes.name = changes.name.trim();
  if (changes.intent !== undefined) changes.intent = changes.intent.trim();
  for (const key of KEYS)
    if (JSON.stringify(changes[key]) === JSON.stringify(scan[key])) delete changes[key];
  return changes;
}

/**
 * Edits to a scan's settings, until they are saved or discarded. Only what was
 * changed is held and sent, so the rest follows the scan as it is re-read.
 */
export function useHorizonScanDraft(
  scan: HorizonScan | null,
  onSaved: (scan: HorizonScan) => void,
) {
  const [draft, setDraft] = useState<Partial<HorizonScanSettings>>({});
  const [saving, setSaving] = useState(false);
  const changes = scan ? changesOf(scan, draft) : {};
  const dirty = Object.keys(changes).length > 0;
  useUnsavedGuard(dirty, "Save or discard your changes to the scan first.");

  async function save() {
    if (!scan || !dirty || saving) return;
    const next = { ...scan, ...changes };
    const missing = !next.name
      ? "Give the scan a name first."
      : !next.intent
        ? "Say what the scan watches for first."
        : nothingToWatch(next);
    if (missing) {
      notifyInfo(missing);
      return;
    }
    setSaving(true);
    try {
      onSaved(await updateHorizonScan(scan.id, changes));
      setDraft({});
    } catch (error) {
      // What was typed stays, to try again.
      notifyError(error, { action: "save the scan" });
    } finally {
      setSaving(false);
    }
  }

  return {
    value: scan && { ...scan, ...draft },
    change: (patch: Partial<HorizonScanSettings>) =>
      setDraft((current) => ({ ...current, ...patch })),
    discard: () => setDraft({}),
    save,
    dirty,
    saving,
  };
}
