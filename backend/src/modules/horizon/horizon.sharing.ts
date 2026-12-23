// Sharing one update with people who can't see the scan that found it. They can
// read it and mark it for themselves; they learn nothing of the scan.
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

/** Which of these updates were shared with the caller. */
export async function sharedAmong(
  db: Db,
  userId: string,
  updateIds: string[],
): Promise<Set<string>> {
  if (!updateIds.length) return new Set();
  const { data, error } = await db
    .from("horizon_update_shares")
    .select("update_id, org_id")
    .eq("user_id", userId)
    .in("update_id", updateIds);
  if (error) throw dbFailure(error, "horizon.shares.read");
  const shares = (data ?? []) as { update_id: string; org_id: string | null }[];
  // Membership is asked for again: a deleted organization keeps its members,
  // and their shares, until it is purged, but opens to nobody.
  const open = new Set<string | null>([null]);
  for (const orgId of new Set(shares.map((share) => share.org_id)))
    if (orgId && (await getOrgRoleOrThrow(userId, orgId, db))) open.add(orgId);
  return new Set(shares.filter((share) => open.has(share.org_id)).map((share) => share.update_id));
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

/**
 * The private scan behind an update, for the one person who can see it: its
 * creator, who alone shares what it finds. Everyone in the organization can
 * already open a public scan's updates.
 */
async function shareableScan(db: Db, args: UpdateArgs): Promise<ServiceResult<ScanRow>> {
  const { data, error } = await db
    .from("horizon_updates")
    .select("scan_id")
    .eq("id", args.updateId)
    .maybeSingle();
  if (error) throw dbFailure(error, "horizon.update.read");
  const scanId = (data as { scan_id: string } | null)?.scan_id;
  const access = scanId ? await loadScanAccess(db, args.userId, scanId) : null;
  if (!access) return failure("not_found", "Update not found.");
  if (access.row.visibility === "organization")
    return failure("conflict", "Everyone in the organization can already open this update.");
  return ok(access.row);
}

async function loadPeople(
  db: Db,
  updateId: string,
  scan: ScanRow,
): Promise<HorizonUpdatePeople> {
  const { data, error } = await db
    .from("horizon_update_shares")
    .select("user_id")
    .eq("update_id", updateId)
    .order("created_at", { ascending: true });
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
    const scan = await shareableScan(db, args);
    return scan.ok ? ok(await loadPeople(db, args.updateId, scan.data)) : scan;
  } catch (error) {
    return internalFailure(error);
  }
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
    const scan = await shareableScan(db, args);
    if (!scan.ok) return scan;
    const recipient = await findProfileUserByEmail(db, email);
    if (!recipient)
      return failure("validation", `${email} does not belong to a Mike user.`);
    if (recipient.id === args.userId)
      return failure("validation", "You cannot share this with yourself.");
    const orgId = scan.data.org_id;
    if (orgId && !(await getOrgRoleOrThrow(recipient.id, orgId, db)))
      return failure("validation", `${email} is not a member of this organization.`);
    const { error } = await db
      .from("horizon_update_shares")
      .upsert(
        { update_id: args.updateId, user_id: recipient.id, org_id: orgId },
        { onConflict: "update_id,user_id", ignoreDuplicates: true },
      );
    if (error) throw dbFailure(error, "horizon.share.write");
    return ok(await loadPeople(db, args.updateId, scan.data));
  } catch (error) {
    return internalFailure(error);
  }
}

export async function unshareHorizonUpdate(
  db: Db,
  args: UpdateArgs & { personId: string },
): Promise<ServiceResult<HorizonUpdatePeople>> {
  try {
    const scan = await shareableScan(db, args);
    if (!scan.ok) return scan;
    const { error } = await db
      .from("horizon_update_shares")
      .delete()
      .eq("update_id", args.updateId)
      .eq("user_id", args.personId);
    if (error) throw dbFailure(error, "horizon.share.delete");
    return ok(await loadPeople(db, args.updateId, scan.data));
  } catch (error) {
    return internalFailure(error);
  }
}
