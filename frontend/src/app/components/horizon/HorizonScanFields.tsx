"use client";

import { useId } from "react";
import type { HorizonFrequency, HorizonScanInput } from "@mike/contracts";
import { ToggleSwitchUI } from "@mike/ui";
import { ModalSelect } from "@/app/components/modals/ModalSelect";
import { ModalTextarea } from "@/app/components/modals/ModalTextarea";
import { PlaybookListField } from "@/app/components/playbooks/PlaybookListField";
import { SETTINGS_CONTROL_CLASS } from "@/app/components/settings/SettingsTextInput";
import { FieldLabel } from "@/app/components/ui/form-field";
import { JURISDICTION_OPTIONS } from "@/app/lib/jurisdictionOptions";
import { HorizonSourcesField } from "./HorizonSourcesField";
import { FREQUENCY_LABELS } from "./horizonLabels";

const FREQUENCIES = Object.entries(FREQUENCY_LABELS).map(([value, label]) => ({
  value,
  label,
}));

/** Why these settings leave a scan nothing to read, or null when they don't. */
export function nothingToWatch(
  value: Pick<HorizonScanInput, "sources" | "topics" | "search_web">,
): string | null {
  if (value.sources.length > 0 || (value.search_web && value.topics.length > 0)) return null;
  return value.search_web
    ? "Add a source or a topic first."
    : "Add a source first, or a topic with web search on.";
}

/**
 * What a scan watches and how it runs, for a new scan or a scan's own page.
 * The name and who can see it are left to each of those.
 */
export function HorizonScanFields({
  value,
  onChange,
  disabled,
  flat = false,
}: {
  value: HorizonScanInput;
  onChange: (patch: Partial<HorizonScanInput>) => void;
  disabled: boolean;
  /** Flat grey inputs, for a page's white card rather than a modal's glass. */
  flat?: boolean;
}) {
  const intentId = useId();
  const frequencyId = useId();
  const Textarea = flat ? "textarea" : ModalTextarea;
  return (
    <>
      <div>
        <FieldLabel htmlFor={intentId}>What it watches for</FieldLabel>
        <Textarea
          id={intentId}
          className={
            flat
              ? `${SETTINGS_CONTROL_CLASS} block max-h-96 min-h-24 resize-none py-2.5 leading-relaxed [field-sizing:content]`
              : undefined
          }
          value={value.intent}
          maxLength={2000}
          disabled={disabled}
          placeholder="What would matter, and to whom"
          onChange={(event) => onChange({ intent: event.target.value })}
        />
        <p className="mt-1.5 text-xs text-gray-500">
          Each update&apos;s relevance is judged against this.
        </p>
      </div>
      <PlaybookListField
        flat={flat}
        label="Jurisdictions"
        value={value.jurisdictions}
        placeholder="United Kingdom, European Union"
        options={JURISDICTION_OPTIONS}
        disabled={disabled}
        onChange={(jurisdictions) => onChange({ jurisdictions })}
      />
      <PlaybookListField
        flat={flat}
        label="Topics"
        value={value.topics}
        placeholder="Children's data, Online safety"
        disabled={disabled}
        onChange={(topics) => onChange({ topics })}
      />
      <PlaybookListField
        flat={flat}
        label="Industries"
        value={value.industries}
        placeholder="Consumer apps"
        disabled={disabled}
        onChange={(industries) => onChange({ industries })}
      />
      <HorizonSourcesField
        flat={flat}
        value={value.sources}
        disabled={disabled}
        onChange={(sources) => onChange({ sources })}
      />
      <div>
        <ToggleSwitchUI
          checked={value.search_web}
          disabled={disabled}
          onCheckedChange={(search_web) => onChange({ search_web })}
        >
          Also search the web
        </ToggleSwitchUI>
        <p className="mt-1.5 text-xs text-gray-500">
          Searches use only the topics and jurisdictions above, so keep client names out of
          them.
        </p>
      </div>
      <div>
        <FieldLabel htmlFor={frequencyId}>How often it runs</FieldLabel>
        <ModalSelect
          className={flat ? SETTINGS_CONTROL_CLASS : undefined}
          variant={flat ? "flat" : "glass"}
          id={frequencyId}
          value={value.frequency}
          options={FREQUENCIES}
          disabled={disabled}
          onChange={(frequency) => onChange({ frequency: frequency as HorizonFrequency })}
        />
        <p className="mt-1.5 text-xs text-gray-500">
          Each run uses the API keys of the person who set the scan up, or the
          organization&apos;s.
        </p>
      </div>
    </>
  );
}
