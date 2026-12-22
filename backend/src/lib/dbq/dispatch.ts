import { safeError } from "../safeError";
import { enqueueDbJob } from "./enqueue";
import { dbJobsEnabled } from "./runner";
import type { Db, DbJob } from "./types";

/**
 * Queue a job. With the job runner switched off (DB_JOBS_ENABLED=false)
 * nothing would claim it, so it runs here, detached from the caller, without
 * retries, and its failure hook runs if it fails.
 */
export async function dispatchDbJob(
  db: Db,
  args: {
    kind: string;
    payload: Record<string, unknown>;
    dedupeKey: string;
    maxAttempts: number;
    runAt?: string;
    handler: (db: Db, job: DbJob) => Promise<unknown>;
    onFailure?: (db: Db, job: DbJob) => Promise<void>;
  },
): Promise<void> {
  if (!dbJobsEnabled()) {
    const now = new Date().toISOString();
    const job: DbJob = {
      id: `inline:${args.dedupeKey}`,
      kind: args.kind,
      payload: args.payload,
      status: "running",
      attempts: 1,
      max_attempts: 1,
      run_at: now,
      claimed_at: now,
      finished_at: null,
      last_error: null,
      dedupe_key: args.dedupeKey,
      result: null,
      created_at: now,
    };
    void args.handler(db, job).catch(async (error) => {
      console.warn(`[${args.kind}] inline job failed`, safeError(error));
      await args.onFailure?.(db, job).catch(() => undefined);
    });
    return;
  }
  await enqueueDbJob(db, {
    kind: args.kind,
    payload: args.payload,
    dedupeKey: args.dedupeKey,
    maxAttempts: args.maxAttempts,
    ...(args.runAt ? { runAt: args.runAt } : {}),
  });
}
