import { z } from "zod";
import type { HorizonScan, HorizonScanInput } from "@mike/contracts";
import {
  getOrgRoleOrThrow,
  isOrgAdmin,
  resolveStandaloneOrgId,
} from "../../lib/access";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { PERSONAL_WORKSPACE, type WorkspaceFilter } from "../../lib/workspace";
import { queueHorizonRun } from "./horizon.jobs";
import { dbFailure, type ScanRow } from "./horizon.shared";

const MAX_SCANS_PER_PERSON = 25;

const words = (max: number) => z.string().trim().min(1).max(max);
const list = (max: number) => z.array(words(120)).max(max);
const source = z.object({
  name: words(200),
  url: z
    .string()
    .trim()
    .max(2_000)
    .refine((value) => {
      try {
        return ["http:", "https:"].includes(new URL(value).protocol);
      } catch {
        return false;
      }
    }, "must be a web address"),
});
const scanInput = z.object({
  name: words(120),
  intent: words(2_000),
  jurisdictions: list(20),
  topics: list(20),
  industries: list(20),
  sources: z.array(source).max(25),
  search_web: z.boolean(),
  frequency: z.enum(["hourly", "daily", "weekly"]),
});
const visibility = z.enum(["private", "organization"]);
const createBody = scanInput.extend({
  org_id: z.string().nullish(),
  visibility: visibility.default("private"),
});
const updateBody = scanInput
  .extend({ visibility, status: z.enum(["active", "paused"]) })
  .partial();

function invalid(error: z.ZodError) {
  const issue = error.issues[0];
  const field = issue?.path.join(".");
  return failure(
    "validation",
    field ? `Check ${field}: ${issue.message}` : "Check the scan's details.",
  );
}

const nothingToWatch = (scan: Pick<HorizonScanInput, "sources" | "search_web" | "topics">) =>
  scan.sources.length === 0 && !(scan.search_web && scan.topics.length > 0);
const NOTHING_TO_WATCH =
  "Add at least one source, or a topic to search the web for.";

type Access = { row: ScanRow; canManage: boolean };

function serialize({ row, canManage }: Access, userId: string): HorizonScan {
  const { user_id, ...scan } = row;
  return { ...scan, is_creator: user_id === userId, can_manage: canManage };
}

/**
 * Who may see and change a scan. In Personal, only its creator. In an
 * organization, membership is required, even of the creator; a shared scan is
 * seen by every member and managed by its creator and the admins.
 */
function accessTo(row: ScanRow, userId: string, isAdmin: boolean): Access | null {
  const isCreator = row.user_id === userId;
  if (!isCreator && row.visibility !== "organization") return null;
  return { row, canManage: isCreator || isAdmin };
}

export async function loadScanAccess(
  db: Db,
  userId: string,
  scanId: string,
): Promise<Access | null> {
  const { data, error } = await db
    .from("horizon_scans")
    .select("*")
    .eq("id", scanId)
    .maybeSingle();
  if (error) throw dbFailure(error, "horizon.scan.read");
  const row = data as ScanRow | null;
  if (!row) return null;
  if (!row.org_id) return accessTo(row, userId, false);
  const role = await getOrgRoleOrThrow(userId, row.org_id, db);
  return role ? accessTo(row, userId, isOrgAdmin(role)) : null;
}

/**
 * The scans the caller can see in one workspace. `workspace` has been checked
 * by resolveWorkspaceFilter; a request that names none is Personal's.
 */
export async function loadVisibleScans(
  db: Db,
  userId: string,
  workspace: WorkspaceFilter,
): Promise<Access[]> {
  const orgId = workspace && workspace !== PERSONAL_WORKSPACE ? workspace : null;
  const role = orgId ? await getOrgRoleOrThrow(userId, orgId, db) : null;
  if (orgId && !role) return [];
  const query = db.from("horizon_scans").select("*");
  const { data, error } = await (orgId
    ? query.eq("org_id", orgId)
    : query.eq("user_id", userId).is("org_id", null)
  ).order("created_at", { ascending: false });
  if (error) throw dbFailure(error, "horizon.scan.list");
  return ((data ?? []) as ScanRow[]).flatMap(
    (row) => accessTo(row, userId, isOrgAdmin(role)) ?? [],
  );
}

export async function listHorizonScans(
  db: Db,
  args: { userId: string; workspace: WorkspaceFilter },
): Promise<ServiceResult<HorizonScan[]>> {
  try {
    const scans = await loadVisibleScans(db, args.userId, args.workspace);
    return ok(scans.map((scan) => serialize(scan, args.userId)));
  } catch (error) {
    return internalFailure(error);
  }
}

export async function getHorizonScan(
  db: Db,
  args: { userId: string; scanId: string },
): Promise<ServiceResult<HorizonScan>> {
  try {
    const access = await loadScanAccess(db, args.userId, args.scanId);
    return access
      ? ok(serialize(access, args.userId))
      : failure("not_found", "Scan not found.");
  } catch (error) {
    return internalFailure(error);
  }
}

export async function createHorizonScan(
  db: Db,
  args: { userId: string; body: unknown },
): Promise<ServiceResult<HorizonScan>> {
  const parsed = createBody.safeParse(args.body);
  if (!parsed.success) return invalid(parsed.error);
  const { org_id, ...input } = parsed.data;
  if (nothingToWatch(input)) return failure("validation", NOTHING_TO_WATCH);
  const org = await resolveStandaloneOrgId(db, { userId: args.userId, orgId: org_id });
  if (!org.ok) return failure("not_found", org.detail);
  if (!org.orgId && input.visibility === "organization")
    return failure("validation", "A scan in Personal can't be shared with an organization.");
  try {
    const { count, error: countError } = await db
      .from("horizon_scans")
      .select("id", { count: "exact", head: true })
      .eq("user_id", args.userId);
    if (countError) throw dbFailure(countError, "horizon.scan.count");
    if ((count ?? 0) >= MAX_SCANS_PER_PERSON)
      return failure(
        "conflict",
        `You can have up to ${MAX_SCANS_PER_PERSON} scans. Delete one to add another.`,
      );
    // Due now: the first run is queued below, and if that fails the sweep
    // finds it.
    const { data, error } = await db
      .from("horizon_scans")
      .insert({ ...input, org_id: org.orgId, user_id: args.userId })
      .select("*")
      .single();
    if (error) throw dbFailure(error, "horizon.scan.create");
    const row = await queueHorizonRun(db, data as ScanRow);
    return ok(serialize({ row, canManage: true }, args.userId));
  } catch (error) {
    return internalFailure(error);
  }
}

/** The scan, for someone who may change it. */
async function manageable(
  db: Db,
  userId: string,
  scanId: string,
): Promise<ServiceResult<ScanRow>> {
  const access = await loadScanAccess(db, userId, scanId);
  if (!access) return failure("not_found", "Scan not found.");
  if (!access.canManage)
    return failure("forbidden", "Only the scan's creator or an organization admin can change it.");
  return ok(access.row);
}

/** The fields that decide what is relevant: a change re-opens old judgments. */
const JUDGED_BY = ["intent", "jurisdictions", "topics", "industries"] as const;

export async function updateHorizonScan(
  db: Db,
  args: { userId: string; scanId: string; body: unknown },
): Promise<ServiceResult<HorizonScan>> {
  const parsed = updateBody.safeParse(args.body);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const found = await manageable(db, args.userId, args.scanId);
    if (!found.ok) return found;
    const row = found.data;
    const patch: Partial<ScanRow> = { ...parsed.data };
    if (nothingToWatch({ ...row, ...patch })) return failure("validation", NOTHING_TO_WATCH);
    if (patch.visibility && patch.visibility !== row.visibility) {
      if (!row.org_id)
        return failure("validation", "A scan in Personal can't be shared with an organization.");
      if (row.user_id !== args.userId)
        return failure("forbidden", "Only the scan's creator can change who sees it.");
    }
    // A scan whose creator has left the organization has nobody to run as;
    // the admin who changes or resumes it takes it on.
    if (
      row.org_id &&
      row.user_id !== args.userId &&
      !(await getOrgRoleOrThrow(row.user_id, row.org_id, db))
    )
      patch.user_id = args.userId;
    if (patch.status === "active" && row.status === "paused") {
      patch.last_error = null;
      patch.next_run_at = new Date().toISOString();
    }
    const rejudge = JUDGED_BY.some(
      (field) =>
        patch[field] !== undefined &&
        JSON.stringify(patch[field]) !== JSON.stringify(row[field]),
    );
    const { data, error } = await db
      .from("horizon_scans")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", row.id)
      .select("*")
      .single();
    if (error) throw dbFailure(error, "horizon.scan.update");
    if (rejudge) {
      const cleared = await db.from("horizon_seen_pages").delete().eq("scan_id", row.id);
      if (cleared.error) throw dbFailure(cleared.error, "horizon.scan.rejudge");
    }
    return ok(serialize({ row: data as ScanRow, canManage: true }, args.userId));
  } catch (error) {
    return internalFailure(error);
  }
}

export async function deleteHorizonScan(
  db: Db,
  args: { userId: string; scanId: string },
): Promise<ServiceResult<null>> {
  try {
    const found = await manageable(db, args.userId, args.scanId);
    if (!found.ok) return found;
    const { error } = await db.from("horizon_scans").delete().eq("id", args.scanId);
    if (error) throw dbFailure(error, "horizon.scan.delete");
    return ok(null);
  } catch (error) {
    return internalFailure(error);
  }
}

export async function runHorizonScanNow(
  db: Db,
  args: { userId: string; scanId: string },
): Promise<ServiceResult<HorizonScan>> {
  try {
    const found = await manageable(db, args.userId, args.scanId);
    if (!found.ok) return found;
    if (found.data.status === "paused")
      return failure("conflict", "Resume the scan before running it.");
    const row = await queueHorizonRun(db, found.data);
    return ok(serialize({ row, canManage: true }, args.userId));
  } catch (error) {
    return internalFailure(error);
  }
}
