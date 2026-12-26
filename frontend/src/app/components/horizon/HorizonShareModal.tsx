"use client";

import { useCallback, useState } from "react";
import { Link2 } from "lucide-react";
import type { HorizonScan, HorizonUpdate, HorizonUpdatePeople } from "@mike/contracts";
import { AccessModal } from "@/app/components/modals/AccessModal";
import { Modal } from "@/app/components/modals/Modal";
import { useAuth } from "@/app/contexts/AuthContext";
import {
  getHorizonUpdatePeople,
  shareHorizonUpdate,
  unshareHorizonUpdate,
} from "@/app/lib/mikeApi";
import { notifyError, notifySuccess } from "@/app/lib/userFacingError";
import { horizonUpdateHref } from "./horizonRoutes";

/** Shares one update with people who can't see the scan that found it. */
export function HorizonShareModal({
  update,
  scan,
  onClose,
}: {
  update: HorizonUpdate;
  /** The scan that found it, or null for someone it was only shared with. */
  scan: HorizonScan | null;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const [people, setPeople] = useState<HorizonUpdatePeople | null>(null);
  const load = useCallback(async (id: string) => {
    const next = await getHorizonUpdatePeople(id);
    setPeople(next);
    return next;
  }, []);

  // An update's title is a sentence, too long to sit beside these.
  const breadcrumb = ["Horizon Scanning", "Share"];
  if (scan?.visibility === "organization")
    return (
      <Modal
        open
        onClose={onClose}
        breadcrumbs={breadcrumb}
        size="md"
        className="h-auto"
        primaryAction={{
          label: "Copy link",
          icon: <Link2 aria-hidden="true" className="h-3.5 w-3.5" />,
          onClick: () => {
            const link = new URL(horizonUpdateHref(update.id), window.location.origin).href;
            // Inside the promise, so a browser without clipboard access
            // reports it like any other failure.
            void Promise.resolve()
              .then(() => navigator.clipboard.writeText(link))
              .then(
                () => notifySuccess("Link copied"),
                (error) => notifyError(error, { action: "copy the link" }),
              );
          },
        }}
      >
        <p className="pb-5 text-sm text-gray-700">
          The scan that found this update is public, so everyone in the organization can
          already open it. Send them the link.
        </p>
      </Modal>
    );
  return (
    <AccessModal
      open
      onClose={onClose}
      resource={{ id: update.id }}
      fetchAccess={load}
      currentUserEmail={user?.email ?? null}
      currentUserId={user?.id ?? null}
      breadcrumb={breadcrumb}
      access={{
        grants: people?.members ?? [],
        orgId: update.org_id,
        visibility: "private",
        resourceNoun: "update",
        viewOnly: true,
        // Its creator, and anyone it was shared with, who sees and can remove
        // only the people they shared it with themselves.
        canManage: true,
        onGrant: async (email) => setPeople(await shareHorizonUpdate(update.id, email)),
        onRevoke: async (email) => {
          const person = people?.members.find((member) => member.email === email);
          if (person) setPeople(await unshareHorizonUpdate(update.id, person.user_id));
        },
      }}
    />
  );
}
