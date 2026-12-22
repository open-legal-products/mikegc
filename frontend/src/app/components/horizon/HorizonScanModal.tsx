"use client";

import { useId, useState } from "react";
import { Loader2 } from "lucide-react";
import type { HorizonFrequency, HorizonScan, HorizonScanInput } from "@mike/contracts";
import { ToggleSwitchUI } from "@mike/ui";
import { AccessVisibilityField } from "@/app/components/modals/AccessVisibilityField";
import { Modal } from "@/app/components/modals/Modal";
import { ModalSelect } from "@/app/components/modals/ModalSelect";
import { ModalTextarea } from "@/app/components/modals/ModalTextarea";
import { PlaybookListField } from "@/app/components/playbooks/PlaybookListField";
import { FieldLabel, FormTextInput } from "@/app/components/ui/form-field";
import { JURISDICTION_OPTIONS } from "@/app/lib/jurisdictionOptions";
import { createHorizonScan, proposeHorizonScan, updateHorizonScan } from "@/app/lib/mikeApi";
import { notifyError } from "@/app/lib/userFacingError";
import { HorizonSourcesField } from "./HorizonSourcesField";
import { FREQUENCY_LABELS, formatHorizonTime, runProblem } from "./horizonLabels";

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
const FREQUENCIES = Object.entries(FREQUENCY_LABELS).map(([value, label]) => ({
  value,
  label,
}));

const inputOf = (scan: HorizonScan): HorizonScanInput => ({
  name: scan.name,
  intent: scan.intent,
  jurisdictions: scan.jurisdictions,
  topics: scan.topics,
  industries: scan.industries,
  sources: scan.sources,
  search_web: scan.search_web,
  frequency: scan.frequency,
});

/** What the last run did, and anything that needs the person's attention. */
function LastRun({ scan }: { scan: HorizonScan }) {
  const problem = runProblem(scan);
  const run = scan.last_run;
  if (!scan.last_run_at) return null;
  return (
    <section aria-label="Last run" className="space-y-1 text-xs text-gray-500">
      <p>
        Last run {formatHorizonTime(scan.last_run_at)}
        {run &&
          `: ${run.checked} new ${run.checked === 1 ? "page" : "pages"} checked, ${run.added} ${run.added === 1 ? "update" : "updates"} added`}
        .
      </p>
      {problem && <p className="text-red-600">{problem}</p>}
      {run && !problem && run.failed_sources.length > 0 && (
        <p className="text-amber-700 [overflow-wrap:anywhere]">
          Couldn&apos;t read: {run.failed_sources.join(", ")}.
        </p>
      )}
      {run && !problem && run.web_search === "failed" && (
        <p className="text-amber-700">The web search didn&apos;t complete.</p>
      )}
      {run && !problem && scan.search_web && run.web_search === "off" && (
        <p className="text-amber-700">
          The web wasn&apos;t searched: web search is off in Settings for the model this
          scan uses.
        </p>
      )}
    </section>
  );
}

/**
 * Sets a scan up, or changes one. A new scan starts from a description, which
 * drafts the settings; nothing is saved until the person has seen them.
 */
export function HorizonScanModal({
  scan,
  orgId,
  organizationName,
  onClose,
  onSaved,
}: {
  /** The scan to change, or null for a new one. */
  scan: HorizonScan | null;
  orgId: string | null;
  organizationName: string | null;
  onClose: () => void;
  onSaved: (scan: HorizonScan) => void;
}) {
  const describeId = useId();
  const nameId = useId();
  const intentId = useId();
  const frequencyId = useId();
  const [step, setStep] = useState<"describe" | "settings">(scan ? "settings" : "describe");
  const [description, setDescription] = useState("");
  const [value, setValue] = useState(scan ? inputOf(scan) : EMPTY);
  const [visibility, setVisibility] = useState(scan?.visibility ?? "private");
  const [busy, setBusy] = useState(false);
  const readOnly = !!scan && !scan.can_manage;
  const locked = busy || readOnly;
  const change = (patch: Partial<HorizonScanInput>) =>
    setValue((current) => ({ ...current, ...patch }));
  const watchesSomething =
    value.sources.length > 0 || (value.search_web && value.topics.length > 0);
  const ready = !!value.name.trim() && !!value.intent.trim() && watchesSomething;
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
    attempt("draft the scan", async () => {
      setValue(await proposeHorizonScan(description.trim(), orgId));
      setStep("settings");
    });
  const save = () => {
    if (!ready || readOnly) return;
    return attempt(scan ? "save the scan" : "create the scan", async () => {
      const input = { ...value, name: value.name.trim(), intent: value.intent.trim() };
      onSaved(
        scan
          ? await updateHorizonScan(scan.id, {
              ...input,
              // Only its creator decides who sees it.
              ...(scan.is_creator && scan.org_id ? { visibility } : {}),
            })
          : await createHorizonScan({ ...input, org_id: orgId, visibility }),
      );
    });
  };

  if (step === "describe")
    return (
      <Modal
        open
        onClose={() => !busy && onClose()}
        breadcrumbs={["Horizon", "New scan"]}
        secondaryAction={{
          label: "Set up myself",
          disabled: busy,
          onClick: () => {
            change({ intent: description.trim() });
            setStep("settings");
          },
        }}
        primaryAction={{
          label: busy ? "Drafting…" : "Draft scan",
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
          <FieldLabel htmlFor={describeId}>What should it watch for?</FieldLabel>
          <ModalTextarea
            id={describeId}
            className="min-h-40"
            value={description}
            maxLength={2000}
            disabled={busy}
            autoFocus
            placeholder="New rules and enforcement on children's data in the UK and EU that would affect a consumer app with teenage users"
            onChange={(event) => setDescription(event.target.value)}
          />
          <p className="mt-2 text-xs text-gray-500">
            This drafts the jurisdictions, topics and sources for you to check before
            anything runs.
          </p>
        </form>
      </Modal>
    );

  return (
    <Modal
      open
      onClose={() => !busy && onClose()}
      breadcrumbs={["Horizon", scan ? scan.name : "New scan"]}
      backAction={
        scan
          ? undefined
          : { label: "Back", disabled: busy, onClick: () => setStep("describe") }
      }
      primaryAction={
        readOnly
          ? undefined
          : {
              label: scan ? "Save" : "Create scan",
              icon: spinner,
              disabled: busy || !ready,
              onClick: () => void save(),
            }
      }
      cancelAction={
        scan
          ? { label: readOnly ? "Close" : "Cancel", onClick: onClose, disabled: busy }
          : false
      }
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
            disabled={locked}
            onChange={(event) => change({ name: event.target.value })}
          />
        </div>
        {scan && <LastRun scan={scan} />}
        <div>
          <FieldLabel htmlFor={intentId}>What it watches for</FieldLabel>
          <ModalTextarea
            id={intentId}
            value={value.intent}
            maxLength={2000}
            disabled={locked}
            placeholder="What would matter, and to whom"
            onChange={(event) => change({ intent: event.target.value })}
          />
          <p className="mt-1.5 text-xs text-gray-500">
            Each update&apos;s relevance is judged against this.
          </p>
        </div>
        <PlaybookListField
          label="Jurisdictions"
          value={value.jurisdictions}
          placeholder="United Kingdom, European Union"
          options={JURISDICTION_OPTIONS}
          disabled={locked}
          onChange={(jurisdictions) => change({ jurisdictions })}
        />
        <PlaybookListField
          label="Topics"
          value={value.topics}
          placeholder="Children's data, Online safety"
          disabled={locked}
          onChange={(topics) => change({ topics })}
        />
        <PlaybookListField
          label="Industries"
          value={value.industries}
          placeholder="Consumer apps"
          disabled={locked}
          onChange={(industries) => change({ industries })}
        />
        <HorizonSourcesField
          value={value.sources}
          disabled={locked}
          onChange={(sources) => change({ sources })}
        />
        <div>
          <ToggleSwitchUI
            checked={value.search_web}
            disabled={locked}
            onCheckedChange={(search_web) => change({ search_web })}
          >
            Also search the web
          </ToggleSwitchUI>
          <p className="mt-1.5 text-xs text-gray-500">
            Searches use only the topics and jurisdictions above, so keep client names out
            of them.
          </p>
        </div>
        <div>
          <FieldLabel htmlFor={frequencyId}>How often it runs</FieldLabel>
          <ModalSelect
            id={frequencyId}
            value={value.frequency}
            options={FREQUENCIES}
            disabled={locked}
            onChange={(frequency) => change({ frequency: frequency as HorizonFrequency })}
          />
          <p className="mt-1.5 text-xs text-gray-500">
            Each run uses the API keys of the person who set the scan up, or the
            organization&apos;s.
          </p>
        </div>
        {(scan ? scan.org_id : orgId) && (
          <AccessVisibilityField
            visibility={visibility}
            onChange={setVisibility}
            organizationName={organizationName}
            resourceNoun="scan"
            disabled={locked || (!!scan && !scan.is_creator)}
          />
        )}
        {!readOnly && !watchesSomething && (
          <p className="text-xs text-gray-500">
            Add at least one source, or a topic to search the web for.
          </p>
        )}
      </form>
    </Modal>
  );
}
