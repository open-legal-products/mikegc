import { z } from "zod";
import type { HorizonFeedPage, HorizonUpdate } from "@mike/contracts";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import type { WorkspaceFilter } from "../../lib/workspace";
import { loadScanAccess, loadVisibleScans } from "./horizon.scans";
import { dbFailure } from "./horizon.shared";

const PAGE_SIZE = 50;

const text = z.string().trim().min(1).max(120).optional();
const feedQuery = z.object({
  view: z.enum(["inbox", "saved", "dismissed"]).default("inbox"),
  sort: z.enum(["relevance", "newest"]).default("relevance"),
  scan: z.uuid().optional(),
  relevance: z.enum(["high", "medium", "low"]).optional(),
  jurisdiction: text,
  topic: text,
  since: z.iso.date().optional(),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export async function listHorizonUpdates(
  db: Db,
  args: { userId: string; workspace: WorkspaceFilter; query: unknown },
): Promise<ServiceResult<HorizonFeedPage>> {
  const parsed = feedQuery.safeParse(args.query);
  if (!parsed.success) return failure("validation", "Check the feed's filters.");
  const query = parsed.data;
  try {
    // The scans the caller can see are the access decision; the function only
    // reads the ones it is handed.
    const scanIds = (await loadVisibleScans(db, args.userId, args.workspace))
      .map((scan) => scan.row.id)
      .filter((id) => !query.scan || id === query.scan);
    if (!scanIds.length) return ok({ updates: [], next_offset: null });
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
    });
    if (error) throw dbFailure(error, "horizon.feed");
    const rows = (data ?? []) as HorizonUpdate[];
    return ok({
      updates: rows.slice(0, PAGE_SIZE),
      next_offset: rows.length > PAGE_SIZE ? query.offset + PAGE_SIZE : null,
    });
  } catch (error) {
    return internalFailure(error);
  }
}

type StateRow = Pick<HorizonUpdate, "read_at" | "saved_at" | "dismissed_at">;
const NO_STATE: StateRow = { read_at: null, saved_at: null, dismissed_at: null };

/** An update from a scan the caller can see, with their own state on it. */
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
    const update = data as Omit<HorizonUpdate, keyof StateRow> | null;
    if (!update || !(await loadScanAccess(db, args.userId, update.scan_id)))
      return failure("not_found", "Update not found.");
    const state = await db
      .from("horizon_update_states")
      .select("read_at, saved_at, dismissed_at")
      .eq("update_id", args.updateId)
      .eq("user_id", args.userId)
      .maybeSingle();
    if (state.error) throw dbFailure(state.error, "horizon.state.read");
    return ok({ ...update, ...((state.data as StateRow | null) ?? NO_STATE) });
  } catch (error) {
    return internalFailure(error);
  }
}

const stateBody = z
  .object({ read: z.boolean(), saved: z.boolean(), dismissed: z.boolean() })
  .partial()
  .refine((body) => Object.values(body).some((value) => value !== undefined));

/** Mark an update read, saved or dismissed, for the caller alone. */
export async function setHorizonUpdateState(
  db: Db,
  args: { userId: string; updateId: string; body: unknown },
): Promise<ServiceResult<HorizonUpdate>> {
  const parsed = stateBody.safeParse(args.body);
  if (!parsed.success)
    return failure("validation", "Say whether the update is read, saved or dismissed.");
  const found = await getHorizonUpdate(db, args);
  if (!found.ok) return found;
  const now = new Date().toISOString();
  const { read, saved, dismissed } = parsed.data;
  // Only the columns asked about, so two changes at once don't undo each other.
  const patch: Partial<StateRow> = {
    ...(read !== undefined && { read_at: read ? now : null }),
    ...(saved !== undefined && { saved_at: saved ? now : null }),
    ...(dismissed !== undefined && { dismissed_at: dismissed ? now : null }),
  };
  const { error } = await db
    .from("horizon_update_states")
    .upsert(
      { update_id: args.updateId, user_id: args.userId, ...patch },
      { onConflict: "update_id,user_id" },
    );
  if (error) return internalFailure(dbFailure(error, "horizon.state.write"));
  return ok({ ...found.data, ...patch });
}
