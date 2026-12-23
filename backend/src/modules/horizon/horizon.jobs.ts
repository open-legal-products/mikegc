import { AppError } from "../../lib/appError";
import { dispatchDbJob } from "../../lib/dbq/dispatch";
import type { DbJob } from "../../lib/dbq/types";
import type { Db } from "../../lib/supabase";
import { ScanDeletedError, runHorizonScan } from "./horizon.run";
import { FREQUENCY_MS, dbFailure, type ScanRow } from "./horizon.shared";

const DUE_PER_SWEEP = 200;
// Longer than a run and its retry can take.
const STALLED_MS = 60 * 60_000;

const now = () => new Date().toISOString();

async function patchScan(db: Db, scanId: string, patch: Partial<ScanRow>) {
  const { error } = await db
    .from("horizon_scans")
    .update({ ...patch, updated_at: now() })
    .eq("id", scanId);
  if (error) throw dbFailure(error, "horizon.run.state");
}

/**
 * Queue a scan's next run and move its schedule on. Claims an idle scan on the
 * schedule it was read with, so that two sweeps, or a sweep and "Run now",
 * queue it once and no run starts beside another. Returns the scan as it now
 * stands.
 */
export async function queueHorizonRun(db: Db, scan: ScanRow): Promise<ScanRow> {
  const { data, error } = await db
    .from("horizon_scans")
    .update({
      next_run_at: new Date(Date.now() + FREQUENCY_MS[scan.frequency]).toISOString(),
      run_state: "queued",
      updated_at: now(),
    })
    .eq("id", scan.id)
    .eq("status", "active")
    .eq("run_state", "idle")
    .eq("next_run_at", scan.next_run_at)
    .select("*")
    .maybeSingle();
  if (error) throw dbFailure(error, "horizon.run.claim");
  if (!data) {
    // It is under way already, or somebody else queued it first.
    const current = await db.from("horizon_scans").select("*").eq("id", scan.id).maybeSingle();
    if (current.error) throw dbFailure(current.error, "horizon.run.read");
    return (current.data as ScanRow | null) ?? scan;
  }
  try {
    await dispatchDbJob(db, {
      kind: "horizon.scan",
      payload: { scan_id: scan.id },
      dedupeKey: `horizon.scan:${scan.id}`,
      maxAttempts: 2,
      handler: handleHorizonScan,
      onFailure: markHorizonScanFailed,
    });
  } catch (cause) {
    // Due again, for the next sweep.
    await patchScan(db, scan.id, { run_state: "idle", next_run_at: scan.next_run_at });
    throw cause;
  }
  return data as ScanRow;
}

/** The sweep: every active scan whose time has come. */
export async function queueDueHorizonScans(db: Db): Promise<number> {
  // A run whose process died without a queue to retry it (DB_JOBS_ENABLED=false).
  const stalled = await db
    .from("horizon_scans")
    .update({ run_state: "idle", updated_at: now() })
    .neq("run_state", "idle")
    .lt("updated_at", new Date(Date.now() - STALLED_MS).toISOString());
  if (stalled.error) throw dbFailure(stalled.error, "horizon.run.unstall");
  const { data, error } = await db
    .from("horizon_scans")
    .select("*")
    .eq("status", "active")
    // One still running is taken up once it is done.
    .eq("run_state", "idle")
    .lte("next_run_at", now())
    .order("next_run_at", { ascending: true })
    .limit(DUE_PER_SWEEP);
  if (error) throw dbFailure(error, "horizon.due.read");
  const due = (data ?? []) as ScanRow[];
  for (const scan of due) await queueHorizonRun(db, scan);
  return due.length;
}

const scanIdOf = (job: DbJob) => {
  const id = job.payload.scan_id;
  if (typeof id !== "string") throw new AppError("horizon.job_invalid", "A horizon job names no scan");
  return id;
};

export async function handleHorizonScan(db: Db, job: DbJob): Promise<void> {
  const scanId = scanIdOf(job);
  const { data, error } = await db
    .from("horizon_scans")
    .select("*")
    .eq("id", scanId)
    .maybeSingle();
  if (error) throw dbFailure(error, "horizon.run.read");
  const scan = data as ScanRow | null;
  if (!scan) return;
  if (scan.status === "paused") return patchScan(db, scanId, { run_state: "idle" });
  await patchScan(db, scanId, { run_state: "running" });
  try {
    const outcome = await runHorizonScan(db, scan);
    await patchScan(db, scanId, {
      run_state: "idle",
      last_run_at: now(),
      last_error: outcome.error,
      last_run: outcome.lastRun,
      ...(outcome.error === "owner_left" ? { status: "paused" } : {}),
    });
  } catch (cause) {
    if (!(cause instanceof ScanDeletedError)) throw cause;
  }
}

/** The run failed for good; the schedule still brings the next one. */
export async function markHorizonScanFailed(db: Db, job: DbJob): Promise<void> {
  await patchScan(db, scanIdOf(job), {
    run_state: "idle",
    last_run_at: now(),
    last_error: "failed",
    last_run: null,
  });
}
