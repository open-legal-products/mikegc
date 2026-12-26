import { PERSONAL_WORKSPACE } from "@/app/contexts/WorkspaceContext";

/** Names a horizon update to draft about in a new assistant chat. */
export const LINKED_HORIZON_PARAM = "horizon";
/** The workspace the update is in, which the new chat has to be in too. */
export const LINKED_HORIZON_ORG_PARAM = "horizon_org";
/** What to draft about it. */
export const LINKED_HORIZON_DRAFT_PARAM = "draft";

export type HorizonDraft = "client_alert" | "internal_update";

/** What the composer suggests beside the update's pill, which carries the update itself. */
const DRAFT_PROMPTS: Record<HorizonDraft, string> = {
  client_alert:
    "Draft a client alert about this update: what changed, who is affected, what they should do and by when. Write it for a business reader, on one page.",
  internal_update:
    "Draft a short note about this update for our legal team: what changed, why it matters to us, and the next steps with suggested owners and dates.",
};

export const horizonDraftPrompt = (draft: string | null) =>
  DRAFT_PROMPTS[draft === "internal_update" ? draft : "client_alert"];

export function assistantPathWithHorizon(
  update: { id: string; org_id: string | null },
  draft: HorizonDraft,
) {
  const params = new URLSearchParams({
    [LINKED_HORIZON_PARAM]: update.id,
    [LINKED_HORIZON_ORG_PARAM]: update.org_id ?? PERSONAL_WORKSPACE,
    [LINKED_HORIZON_DRAFT_PARAM]: draft,
  });
  return `/assistant?${params.toString()}`;
}
