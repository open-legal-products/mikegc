"use client";

import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import type { HorizonScan, HorizonScanInput } from "@mike/contracts";
import { AccessVisibilityField } from "@/app/components/modals/AccessVisibilityField";
import { Modal } from "@/app/components/modals/Modal";
import { ModalTextarea } from "@/app/components/modals/ModalTextarea";
import { FieldLabel, FormTextInput } from "@/app/components/ui/form-field";
import { createHorizonScan, proposeHorizonScan } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { HorizonScanFields, nothingToWatch } from "./HorizonScanFields";

const EMPTY: HorizonScanInput = {
  name: "",
  intent: "",
  jurisdictions: [],
  topics: [],
  industries: [],
  sources: [],
  search_web: true,
  frequency: "daily",
};

/**
 * Sets a scan up; one that exists is changed on its own page. It starts from a description, which
 * drafts the settings; nothing is saved until the person has seen them.
 */
export function HorizonScanModal({
  orgId,
  organizationName,
  onClose,
  onSaved,
}: {
  orgId: string | null;
  organizationName: string | null;
  onClose: () => void;
  onSaved: (scan: HorizonScan) => void;
}) {
  const describeId = useId();
  const nameId = useId();
  const [step, setStep] = useState<"describe" | "settings">("describe");
  const [description, setDescription] = useState("");
  const [value, setValue] = useState(EMPTY);
  const [visibility, setVisibility] = useState<HorizonScan["visibility"]>("private");
  const [busy, setBusy] = useState(false);
  /** They tried to save a scan with nothing to watch. */
  const [warned, setWarned] = useState(false);
  const change = (patch: Partial<HorizonScanInput>) =>
    setValue((current) => ({ ...current, ...patch }));
  const missing = nothingToWatch(value);
  const ready = !!value.name.trim() && !!value.intent.trim();
  const spinner = busy ? <Loader2 className="h-4 w-4 animate-spin" /> : undefined;

  async function attempt(action: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      notifyError(error, { action });
    } finally {
      setBusy(false);
    }
  }
  const propose = () =>
    attempt("generate the scan", async () => {
      setValue(await proposeHorizonScan(description.trim(), orgId));
      setStep("settings");
    });
  const save = () => {
    if (!ready) return;
    setWarned(!!missing);
    if (missing) return;
    return attempt("create the scan", async () => {
      const input = { ...value, name: value.name.trim(), intent: value.intent.trim() };
      onSaved(await createHorizonScan({ ...input, org_id: orgId, visibility }));
    });
  };

  if (step === "describe")
    return (
      <Modal
        open
        onClose={() => !busy && onClose()}
        className="h-auto max-h-[calc(100vh-2rem)]"
        breadcrumbs={["Horizon Scanning", "New scan"]}
        secondaryAction={{
          label: "Enter Manually",
          // Black.
          variant: "primary",
          disabled: busy,
          onClick: () => {
            change({ intent: description.trim() });
            setStep("settings");
          },
        }}
        primaryAction={{
          label: busy ? "Generating…" : "Generate scan",
          icon: spinner,
          disabled: busy || !description.trim(),
          onClick: () => void propose(),
        }}
        cancelAction={{ label: "Cancel", onClick: onClose, disabled: busy }}
      >
        <form
          className="min-h-0 flex-1 pb-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (description.trim()) void propose();
          }}
        >
          <FieldLabel htmlFor={describeId}>
            Describe the regulatory changes to be reviewed
          </FieldLabel>
          <ModalTextarea
            id={describeId}
            className="min-h-40"
            value={description}
            maxLength={2000}
            disabled={busy}
            autoFocus
            onChange={(event) => setDescription(event.target.value)}
          />
        </form>
      </Modal>
    );

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      breadcrumbs={["Horizon Scanning", "New scan"]}
      backAction={{ label: "Back", disabled: busy, onClick: () => setStep("describe") }}
      footerStatus={
        warned && missing ? (
          <span role="alert" className="text-sm text-amber-700">
            {missing}
          </span>
        ) : undefined
      }
      primaryAction={{
        label: "Create scan",
        icon: spinner,
        disabled: busy || !ready,
        onClick: () => void save(),
      }}
      cancelAction={false}
    >
      <form
        data-modal-scroll="vertical"
        className="min-h-0 flex-1 space-y-6 overflow-y-auto pb-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div>
          <FieldLabel htmlFor={nameId}>Scan name</FieldLabel>
          <FormTextInput
            id={nameId}
            variant="minimal"
            value={value.name}
            maxLength={120}
            placeholder="Add scan name"
            disabled={busy}
            onChange={(event) => change({ name: event.target.value })}
          />
        </div>
        <HorizonScanFields value={value} disabled={busy} onChange={change} />
        {orgId && (
          <AccessVisibilityField
            visibility={visibility}
            onChange={setVisibility}
            organizationName={organizationName}
            resourceNoun="scan"
            disabled={busy}
          />
        )}
      </form>
    </Modal>
  );
}
