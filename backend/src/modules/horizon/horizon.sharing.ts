// Sharing one update with people who can't see the scan that found it. They can
// read it, mark it for themselves and share it on; they learn nothing of what
// the scan is asked to look for.
import { z } from "zod";
import type { HorizonSharedTerms, HorizonUpdatePeople } from "@mike/contracts";
import { getOrgRoleOrThrow } from "../../lib/access";
import { selectInBatches, uniqueIds } from "../../lib/batchedQuery";
import { failure, internalFailure, ok, type ServiceResult } from "../../lib/serviceResult";
import type { Db } from "../../lib/supabase";
import { findProfileUserByEmail, loadCreatorProfiles } from "../../lib/userLookup";
import { loadScanAccess } from "./horizon.scans";
import { dbFailure, type ScanRow } from "./horizon.shared";

type UpdateArgs = { userId: string; updateId: string };

/** Which of these updates were shared with the caller, and by whom where it is known. */
export async function sharedAmong(
  db: Db,
  userId: string,
  updateIds: string[],
): Promise<Map<string, string | null>> {
  if (!updateIds.length) return new Map();
  const { data, error } = await db
    .from("horizon_update_shares")
    .select("update_id, org_id, shared_by")
    .eq("user_id", userId)
    .in("update_id", updateIds);
  if (error) throw dbFailure(error, "horizon.shares.read");
  const shares = (data ?? []) as {
    update_id: string;
    org_id: string | null;
    shared_by: string | null;
  }[];
  // Membership is asked for again: a deleted organization keeps its members,
  // and their shares, until it is purged, but opens to nobody.
  const open = new Set<string | null>([null]);
  for (const orgId of new Set(shares.map((share) => share.org_id)))
    if (orgId && (await getOrgRoleOrThrow(userId, orgId, db))) open.add(orgId);
  return new Map(
    shares
      .filter((share) => open.has(share.org_id))
      .map((share) => [share.update_id, share.shared_by ?? null]),
  );
}

/**
 * The jurisdictions and topics of what was shared with the caller in one
 * workspace, which the caller was found to have access to. The feed can be
 * filtered by these though their scans can't be seen.
 */
export async function loadSharedTerms(
  db: Db,
  userId: string,
  orgId: string | null,
): Promise<HorizonSharedTerms> {
  const shares = db.from("horizon_update_shares").select("update_id").eq("user_id", userId);
  const { data, error } = await (orgId ? shares.eq("org_id", orgId) : shares.is("org_id", null));
  if (error) throw dbFailure(error, "horizon.shares.read");
  const updates = await selectInBatches<{ jurisdiction: string | null; topic: string | null }>(
    "Reading what shared updates are about",
    ((data ?? []) as { update_id: string }[]).map((share) => share.update_id),
    (batch) => db.from("horizon_updates").select("jurisdiction, topic").in("id", batch),
  );
  return {
    jurisdictions: uniqueIds(updates.map((update) => update.jurisdiction)),
    topics: uniqueIds(updates.map((update) => update.topic)),
  };
}

type Shareable = {
  scan: Pick<ScanRow, "user_id" | "org_id">;
  /** The caller, when the update was only shared with them. */
  recipient: string | null;
};

/**
 * The private scan behind an update, for whoever can share it: its creator,
 * and the people it was shared with. Everyone in the organization can already
 * open a public scan's updates.
 */
async function shareable(db: Db, args: UpdateArgs): Promise<ServiceResult<Shareable>> {
  const { data, error } = await db
    .from("horizon_updates")
    .select("scan_id")
    .eq("id", args.updateId)
    .maybeSingle();
  if (error) throw dbFailure(error, "horizon.update.read");
  const scanId = (data as { scan_id: string } | null)?.scan_id;
  if (!scanId) return failure("not_found", "Update not found.");
  const access = await loadScanAccess(db, args.userId, scanId);
  if (access?.row.visibility === "organization")
    return failure("conflict", "Everyone in the organization can already open this update.");
  if (access) return ok({ scan: access.row, recipient: null });
  if (!(await sharedAmong(db, args.userId, [args.updateId])).has(args.updateId))
    return failure("not_found", "Update not found.");
  return ok({ scan: await loadScanOwner(db, scanId), recipient: args.userId });
}

export async function loadScanOwner(
  db: Db,
  scanId: string,
): Promise<Pick<ScanRow, "user_id" | "org_id">> {
  const { data, error } = await db
    .from("horizon_scans")
    .select("user_id, org_id")
    .eq("id", scanId)
    .single();
  if (error) throw dbFailure(error, "horizon.scan.read");
  return data as { user_id: string; org_id: string | null };
}

/** Who can read an update: everyone, for its creator; else those the caller shared it with. */
async function loadPeople(
  db: Db,
  updateId: string,
  { scan, recipient }: Shareable,
): Promise<HorizonUpdatePeople> {
  const all = db.from("horizon_update_shares").select("user_id").eq("update_id", updateId);
  const { data, error } = await (recipient ? all.eq("shared_by", recipient) : all).order(
    "created_at",
    { ascending: true },
  );
  if (error) throw dbFailure(error, "horizon.shares.read");
  const shares = (data ?? []) as { user_id: string }[];
  const profiles = await loadCreatorProfiles(db, [scan, ...shares]);
  const person = (userId: string) => ({
    user_id: userId,
    display_name: null,
    profile_photo: null,
    ...profiles.get(userId),
    email: profiles.get(userId)?.email ?? null,
  });
  return {
    owner: { ...person(scan.user_id), role: "owner" },
    members: shares.map(({ user_id }) => {
      const shared = person(user_id);
      return { ...shared, email: shared.email ?? "", role: "viewer" as const };
    }),
  };
}

export async function listHorizonUpdatePeople(
  db: Db,
  args: UpdateArgs,
): Promise<ServiceResult<HorizonUpdatePeople>> {
  try {
    const found = await shareable(db, args);
    return found.ok ? ok(await loadPeople(db, args.updateId, found.data)) : found;
  } catch (error) {
    return internalFailure(error);
  }
}

async function canOpen(db: Db, updateId: string, personId: string, { scan }: Shareable) {
  if (personId === scan.user_id) return true;
  const { data, error } = await db
    .from("horizon_update_shares")
    .select("user_id")
    .eq("update_id", updateId)
    .eq("user_id", personId)
    .maybeSingle();
  if (error) throw dbFailure(error, "horizon.shares.read");
  return !!data;
}

const shareBody = z.object({ email: z.string().trim().toLowerCase().pipe(z.email()) });

/** Share an update with one person; in an organization, only with a member. */
export async function shareHorizonUpdate(
  db: Db,
  args: UpdateArgs & { body: unknown },
): Promise<ServiceResult<HorizonUpdatePeople>> {
  const parsed = shareBody.safeParse(args.body);
  if (!parsed.success) return failure("validation", "A valid email address is required");
  const { email } = parsed.data;
  try {
    const found = await shareable(db, args);
    if (!found.ok) return found;
    const person = await findProfileUserByEmail(db, email);
    if (!person)
      return failure("validation", `${email} does not belong to a Mike user.`);
    if (person.id === args.userId)
      return failure("validation", "You cannot share this with yourself.");
    const orgId = found.data.scan.org_id;
    if (orgId && !(await getOrgRoleOrThrow(person.id, orgId, db)))
      return failure("validation", `${email} is not a member of this organization.`);
    // Someone it was shared with isn't told of the others, so adding one of
    // them would seem to do nothing.
    if (found.data.recipient && (await canOpen(db, args.updateId, person.id, found.data)))
      return failure("validation", `${email} can already open this update.`);
    const { error } = await db
      .from("horizon_update_shares")
      .upsert(
        {
          update_id: args.updateId,
          user_id: person.id,
          org_id: orgId,
          shared_by: args.userId,
        },
        { onConflict: "update_id,user_id", ignoreDuplicates: true },
      );
    if (error) throw dbFailure(error, "horizon.share.write");
    return ok(await loadPeople(db, args.updateId, found.data));
  } catch (error) {
    return internalFailure(error);
  }
}

export async function unshareHorizonUpdate(
  db: Db,
  args: UpdateArgs & { personId: string },
): Promise<ServiceResult<HorizonUpdatePeople>> {
  try {
    const found = await shareable(db, args);
    if (!found.ok) return found;
    const share = db
      .from("horizon_update_shares")
      .delete()
      .eq("update_id", args.updateId)
      .eq("user_id", args.personId);
    // Only its creator takes back what someone else shared.
    const { recipient } = found.data;
    const { error } = await (recipient ? share.eq("shared_by", recipient) : share);
    if (error) throw dbFailure(error, "horizon.share.delete");
    return ok(await loadPeople(db, args.updateId, found.data));
  } catch (error) {
    return internalFailure(error);
  }
}
