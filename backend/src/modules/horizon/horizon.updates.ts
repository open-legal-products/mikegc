import { z } from "zod";
import type { HorizonFeedPage, HorizonMarked, HorizonUpdate } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { loadCreatorProfiles, profileAttributionName } from "../../lib/userLookup";
import { PERSONAL_WORKSPACE, type WorkspaceFilter } from "../../lib/workspace";
import { loadScanAccess, loadVisibleScans } from "./horizon.scans";
import { dbFailure } from "./horizon.shared";
import { loadSharedTerms, sharedAmong } from "./horizon.sharing";

const PAGE_SIZE = 50;

const text = z.string().trim().min(1).max(120).optional();
const feedQuery = z.object({
  view: z.enum(["inbox", "saved", "dismissed"]).default("inbox"),
  sort: z.enum(["found", "relevance", "newest"]).default("found"),
  // One scan's, or those other people shared with the caller.
  scan: z.union([z.uuid(), z.literal("shared")]).optional(),
  relevance: z.enum(["high", "medium", "low"]).optional(),
  jurisdiction: text,
  topic: text,
  search: z.string().trim().max(200).optional(),
  since: z.iso.date().optional(),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

/** Names whoever shared each update, whose id stays here. */
async function nameSharers(
  db: Db,
  rows: (Omit<HorizonUpdate, "org_id"> & { shared_by: string | null })[],
  orgId: string | null,
): Promise<HorizonUpdate[]> {
  const sharers = rows.flatMap((row) => (row.shared_by ? [{ user_id: row.shared_by }] : []));
  const profiles = sharers.length ? await loadCreatorProfiles(db, sharers) : null;
  return rows.map((row) => ({
    ...row,
    org_id: orgId,
    shared_by:
      row.shared_by && profileAttributionName(profiles?.get(row.shared_by), "Another person"),
  }));
}

export async function listHorizonUpdates(
  db: Db,
  args: { userId: string; workspace: WorkspaceFilter; query: unknown },
): Promise<ServiceResult<HorizonFeedPage>> {
  const parsed = feedQuery.safeParse(args.query);
  if (!parsed.success) return failure("validation", "Check the feed's filters.");
  const query = parsed.data;
  try {
    // The scans the caller can see are the access decision; the function only
    // reads the ones it is handed, and what was shared with the caller.
    const scanIds = (await loadVisibleScans(db, args.userId, args.workspace))
      .map((scan) => scan.row.id)
      .filter((id) => !query.scan || id === query.scan);
    const shared = !query.scan || query.scan === "shared";
    const orgId =
      args.workspace && args.workspace !== PERSONAL_WORKSPACE ? args.workspace : null;
    const sharedTerms =
      query.offset === 0 ? await loadSharedTerms(db, args.userId, orgId) : null;
    if (!scanIds.length && !shared)
      return ok({ updates: [], next_offset: null, shared_terms: sharedTerms });
    const { data, error } = await db.rpc("horizon_feed", {
      p_user_id: args.userId,
      p_scan_ids: scanIds,
      p_view: query.view,
      p_relevance: query.relevance ?? null,
      p_jurisdiction: query.jurisdiction ?? null,
      p_topic: query.topic ?? null,
      p_since: query.since ?? null,
      p_sort: query.sort,
      // One more than a page, to know whether another follows.
      p_limit: PAGE_SIZE + 1,
      p_offset: query.offset,
      p_search: query.search || null,
      p_shared: shared,
      p_shared_org: orgId,
    });
    if (error) throw dbFailure(error, "horizon.feed");
    const rows = (data ?? []) as HorizonUpdate[];
    return ok({
      updates: await nameSharers(db, rows.slice(0, PAGE_SIZE), orgId),
      next_offset: rows.length > PAGE_SIZE ? query.offset + PAGE_SIZE : null,
      shared_terms: sharedTerms,
    });
  } catch (error) {
    return internalFailure(error);
  }
}

type StateRow = Pick<HorizonUpdate, "read_at" | "saved_at" | "dismissed_at">;
const NO_STATE: StateRow = { read_at: null, saved_at: null, dismissed_at: null };

/** An update the caller can see, by its scan or a share, with their own state on it. */
export async function getHorizonUpdate(
  db: Db,
  args: { userId: string; updateId: string },
): Promise<ServiceResult<HorizonUpdate>> {
  try {
    const { data, error } = await db
      .from("horizon_updates")
      .select(
        "id, scan_id, url, source_name, title, summary, kind, jurisdiction, topic, relevance, relevance_reason, impact, quote, published_on, key_date, key_date_label, basis, created_at",
      )
      .eq("id", args.updateId)
      .maybeSingle();
    if (error) throw dbFailure(error, "horizon.update.read");
    const update = data as (Omit<HorizonUpdate, keyof StateRow> & { scan_id: string }) | null;
    if (!update) return failure("not_found", "Update not found.");
    const access = await loadScanAccess(db, args.userId, update.scan_id);
    if (!access && !(await sharedAmong(db, args.userId, [update.id])).has(update.id))
      return failure("not_found", "Update not found.");
    const scan = access?.row ?? (await loadScanOwner(db, update.scan_id));
    const state = await db
      .from("horizon_update_states")
      .select("read_at, saved_at, dismissed_at")
      .eq("update_id", args.updateId)
      .eq("user_id", args.userId)
      .maybeSingle();
    if (state.error) throw dbFailure(state.error, "horizon.state.read");
    const [named] = await nameSharers(
      db,
      [
        {
          ...update,
          ...((state.data as StateRow | null) ?? NO_STATE),
          shared_by: access ? null : scan.user_id,
          // A share opens the update, not what its scan was asked to look for.
          ...(!access && { scan_id: null, relevance_reason: "" }),
        },
      ],
      scan.org_id,
    );
    return ok(named);
  } catch (error) {
    return internalFailure(error);
  }
}

async function loadScanOwner(db: Db, scanId: string) {
  const { data, error } = await db
    .from("horizon_scans")
    .select("user_id, org_id")
    .eq("id", scanId)
    .single();
  if (error) throw dbFailure(error, "horizon.scan.read");
  return data as { user_id: string; org_id: string | null };
}

const stateBody = z
  .object({ read: z.boolean(), saved: z.boolean(), dismissed: z.boolean() })
  .partial()
  .refine((body) => Object.values(body).some((value) => value !== undefined));
const STATE_PROBLEM = "Say whether the update is read, saved or dismissed.";

/** Only the columns asked about, so two changes at once don't undo each other. */
function statePatch({ read, saved, dismissed }: z.infer<typeof stateBody>): Partial<StateRow> {
  const now = new Date().toISOString();
  return {
    ...(read !== undefined && { read_at: read ? now : null }),
    ...(saved !== undefined && { saved_at: saved ? now : null }),
    ...(dismissed !== undefined && { dismissed_at: dismissed ? now : null }),
  };
}

/** Mark an update read, saved or dismissed, for the caller alone. */
export async function setHorizonUpdateState(
  db: Db,
  args: { userId: string; updateId: string; body: unknown },
): Promise<ServiceResult<HorizonUpdate>> {
  const parsed = stateBody.safeParse(args.body);
  if (!parsed.success)
    return failure("validation", STATE_PROBLEM);
  const found = await getHorizonUpdate(db, args);
  if (!found.ok) return found;
  const patch = statePatch(parsed.data);
  // As stored: another mark may have been made since the update was read.
  const { data, error } = await db
    .from("horizon_update_states")
    .upsert(
      { update_id: args.updateId, user_id: args.userId, ...patch },
      { onConflict: "update_id,user_id" },
    )
    .select("read_at, saved_at, dismissed_at")
    .single();
  if (error) return internalFailure(dbFailure(error, "horizon.state.write"));
  return ok({ ...found.data, ...(data as StateRow) });
}

const idsBody = z.object({ ids: z.array(z.uuid()).min(1).max(100) });

/**
 * Mark several updates at once, for the caller alone. Those that are gone, or
 * that they can't see, are left out of the answer rather than failing the rest.
 */
export async function setHorizonUpdateStates(
  db: Db,
  args: { userId: string; body: unknown },
): Promise<ServiceResult<HorizonMarked>> {
  const ids = idsBody.safeParse(args.body);
  if (!ids.success) return failure("validation", "Choose between 1 and 100 updates.");
  const state = stateBody.safeParse(args.body);
  if (!state.success) return failure("validation", STATE_PROBLEM);
  try {
    const { data, error } = await db
      .from("horizon_updates")
      .select("id, scan_id")
      .in("id", ids.data.ids);
    if (error) throw dbFailure(error, "horizon.updates.read");
    const found = (data ?? []) as { id: string; scan_id: string }[];
    const scanIds = [...new Set(found.map((update) => update.scan_id))];
    const access = await Promise.all(
      scanIds.map((scanId) => loadScanAccess(db, args.userId, scanId)),
    );
    const visible = new Set(scanIds.filter((_, index) => access[index]));
    const hidden = found.filter((update) => !visible.has(update.scan_id));
    const shared = await sharedAmong(db, args.userId, hidden.map(({ id }) => id));
    const marked = found
      .filter((update) => visible.has(update.scan_id) || shared.has(update.id))
      .map(({ id }) => id);
    const patch = statePatch(state.data);
    if (marked.length > 0) {
      const written = await db.from("horizon_update_states").upsert(
        marked.map((id) => ({ update_id: id, user_id: args.userId, ...patch })),
        { onConflict: "update_id,user_id" },
      );
      if (written.error) throw dbFailure(written.error, "horizon.state.write");
    }
    return ok({ ids: marked, state: patch });
  } catch (error) {
    return internalFailure(error);
  }
}
