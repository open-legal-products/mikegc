"use client";

import { useRouter } from "next/navigation";
import type { HorizonScan, HorizonUpdate } from "@mike/contracts";
import { DropdownItem, DropdownSeparator } from "@mike/ui";
import { assistantPathWithHorizon, type HorizonDraft } from "@/app/lib/assistantHorizonLink";
import { count, isRunning, type UpdateMark } from "./horizonLabels";
import { horizonScanHref, horizonUpdateHref } from "./horizonRoutes";
import type { ScanActions } from "./useHorizonScanActions";

type MenuProps = {
  /** Closes the menu once something in it is chosen. */
  close: () => void;
  /** Given when the menu acts on the selected rows. */
  onDeselect?: () => void;
};

function Item({
  label,
  close,
  act,
  destructive,
  disabled,
}: {
  label: string;
  close: () => void;
  act: () => void;
  destructive?: boolean;
  disabled?: boolean;
}) {
  return (
    <DropdownItem
      variant={destructive ? "destructive" : "default"}
      disabled={disabled}
      onSelect={() => {
        close();
        act();
      }}
    >
      {label}
    </DropdownItem>
  );
}

/**
 * The one menu for updates: a row's button, its context menu and the
 * toolbar's Actions menu all show it, so they offer the same things.
 */
export function UpdateMenuItems({
  updates,
  onMark,
  onShare,
  close,
  onDeselect,
}: MenuProps & {
  updates: HorizonUpdate[];
  onShare: (update: HorizonUpdate) => void;
  onMark: (updates: HorizonUpdate[], state: UpdateMark) => void;
}) {
  const router = useRouter();
  const single = updates.length === 1 ? updates[0] : null;
  const draft = (id: string, kind: HorizonDraft) =>
    router.push(assistantPathWithHorizon(id, kind));
  // Each change is offered for the rows it would change.
  const change = (
    affected: HorizonUpdate[],
    state: UpdateMark,
    one: string,
    many: (updates: string) => string,
  ) =>
    affected.length > 0 && (
      <Item
        label={single ? one : many(count(affected.length, "update"))}
        close={close}
        act={() => onMark(affected, state)}
      />
    );
  return (
    <>
      {onDeselect && <Item label="Deselect rows" close={close} act={onDeselect} />}
      {single && (
        <>
          <Item
            label="Open"
            close={close}
            act={() => router.push(horizonUpdateHref(single.id))}
          />
          <Item
            label="Draft client alert"
            close={close}
            act={() => draft(single.id, "client_alert")}
          />
          <Item
            label="Draft internal update"
            close={close}
            act={() => draft(single.id, "internal_update")}
          />
          {single.scan_id && (
            <Item label="Share" close={close} act={() => onShare(single)} />
          )}
        </>
      )}
      <DropdownSeparator />
      {change(
        updates.filter((update) => !update.saved_at),
        { saved: true },
        "Save",
        (n) => `Save ${n}`,
      )}
      {change(
        updates.filter((update) => update.saved_at),
        { saved: false },
        "Remove from saved",
        (n) => `Remove ${n} from saved`,
      )}
      {change(
        updates.filter((update) => !update.read_at),
        { read: true },
        "Mark as read",
        (n) => `Mark ${n} as read`,
      )}
      {change(
        updates.filter((update) => update.read_at),
        { read: false },
        "Mark as unread",
        (n) => `Mark ${n} as unread`,
      )}
      {change(
        updates.filter((update) => !update.dismissed_at),
        { dismissed: true },
        "Dismiss",
        (n) => `Dismiss ${n}`,
      )}
      {change(
        updates.filter((update) => update.dismissed_at),
        { dismissed: false },
        "Move back to updates",
        (n) => `Move ${n} back`,
      )}
    </>
  );
}

/** The one menu for scans. Changes are offered for the ones the viewer manages. */
export function ScanMenuItems({
  scans,
  actions,
  onEdit,
  close,
  onDeselect,
}: MenuProps & {
  scans: HorizonScan[];
  actions: ScanActions;
  onEdit: (scan: HorizonScan) => void;
}) {
  const router = useRouter();
  const single = scans.length === 1 ? scans[0] : null;
  const managed = scans.filter((scan) => scan.can_manage);
  const active = managed.filter((scan) => scan.status !== "paused");
  const paused = managed.filter((scan) => scan.status === "paused");
  const runnable = active.filter((scan) => !isRunning(scan));
  const label = (one: string, verb: string, affected: HorizonScan[]) =>
    single ? one : `${verb} ${count(affected.length, "scan")}`;
  return (
    <>
      {onDeselect && <Item label="Deselect rows" close={close} act={onDeselect} />}
      {single && (
        <Item
          label="Open"
          close={close}
          act={() => router.push(horizonScanHref(single.id))}
        />
      )}
      {single?.can_manage && (
        <Item label="Edit" close={close} act={() => onEdit(single)} />
      )}
      {(single ? active : runnable).length > 0 && (
        <Item
          label={label("Run now", "Run", runnable)}
          disabled={runnable.length === 0}
          close={close}
          act={() => actions.run(runnable)}
        />
      )}
      {active.length > 0 && (
        <Item
          label={label("Pause", "Pause", active)}
          close={close}
          act={() => actions.setPaused(active, true)}
        />
      )}
      {paused.length > 0 && (
        <Item
          label={label("Resume", "Resume", paused)}
          close={close}
          act={() => actions.setPaused(paused, false)}
        />
      )}
      {managed.length > 0 && (
        <>
          <DropdownSeparator />
          <Item
            label={label("Delete", "Delete", managed)}
            destructive
            close={close}
            act={() => actions.askToDelete(managed)}
          />
        </>
      )}
    </>
  );
}
