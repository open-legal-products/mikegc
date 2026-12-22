"use client";

import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import type { HorizonCatalogueSource, HorizonSource } from "@mike/contracts";
import {
  Dropdown,
  DropdownCheckboxItem,
  DropdownContent,
  DropdownTrigger,
  PillButtonUI,
  TextButtonUI,
} from "@mike/ui";
import { FieldLabel, FormTextInput } from "@/app/components/ui/form-field";
import { listHorizonSources } from "@/app/lib/mikeApi";

/** The web address typed, with https:// when no scheme was, or null. */
export function sourceAddress(text: string): URL | null {
  const typed = text.trim();
  if (!typed || /\s/.test(typed)) return null;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(typed) ? typed : `https://${typed}`);
    return /^https?:$/.test(url.protocol) && url.hostname.includes(".") ? url : null;
  } catch {
    return null;
  }
}

/** The pages and feeds a scan reads: chosen from official ones, or added by address. */
export function HorizonSourcesField({
  value,
  onChange,
  disabled,
}: {
  value: HorizonSource[];
  onChange: (value: HorizonSource[]) => void;
  disabled: boolean;
}) {
  const id = useId();
  const errorId = useId();
  const [catalogue, setCatalogue] = useState<HorizonCatalogueSource[]>([]);
  const [address, setAddress] = useState("");
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    let active = true;
    // Without it the menu isn't offered; an address can still be typed.
    listHorizonSources().then(
      (sources) => active && setCatalogue(sources),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);
  const has = (url: string) => value.some((source) => source.url === url);
  const remove = (url: string) => onChange(value.filter((source) => source.url !== url));

  function add() {
    const url = sourceAddress(address);
    setInvalid(!url);
    if (!url) return;
    if (!has(url.href))
      onChange([...value, { name: url.hostname.replace(/^www\./, ""), url: url.href }]);
    setAddress("");
  }

  return (
    <div>
      <FieldLabel htmlFor={id}>Sources</FieldLabel>
      {value.length > 0 && (
        <ul aria-label="Sources" className="mb-2 space-y-1">
          {value.map((source) => (
            <li key={source.url} className="flex items-start gap-2">
              <div className="min-w-0 flex-1 py-1">
                <p className="text-sm text-gray-700 [overflow-wrap:anywhere]">{source.name}</p>
                <p className="text-xs text-gray-400 [overflow-wrap:anywhere]">{source.url}</p>
              </div>
              {!disabled && (
                <TextButtonUI
                  type="button"
                  size="icon-xs"
                  aria-label={`Remove ${source.name}`}
                  title="Remove"
                  className="mt-1"
                  onClick={() => remove(source.url)}
                >
                  <X aria-hidden="true" className="h-3.5 w-3.5" />
                </TextButtonUI>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2">
          <FormTextInput
            id={id}
            value={address}
            placeholder="Add a news page or feed address"
            className="min-w-0 flex-[1_1_14rem]"
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(event) => {
              setAddress(event.target.value);
              setInvalid(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              // Adds the source instead of saving the scan.
              event.preventDefault();
              add();
            }}
          />
          <PillButtonUI type="button" tone="white" size="sm" disabled={!address.trim()} onClick={add}>
            Add
          </PillButtonUI>
          {catalogue.length > 0 && (
            <Dropdown>
              <DropdownTrigger asChild>
                <PillButtonUI type="button" tone="white" size="sm">
                  Official sources
                </PillButtonUI>
              </DropdownTrigger>
              <DropdownContent
                align="end"
                collisionPadding={12}
                className="max-h-72 w-80 overflow-y-auto"
              >
                {catalogue.map((source) => (
                  <DropdownCheckboxItem
                    key={source.url}
                    checked={has(source.url)}
                    onCheckedChange={(checked) =>
                      checked
                        ? onChange([...value, { name: source.name, url: source.url }])
                        : remove(source.url)
                    }
                    // Stays open so several can be chosen in a row.
                    onSelect={(event) => event.preventDefault()}
                  >
                    <span className="min-w-0">
                      {source.name}
                      <span className="block text-xs text-gray-400">{source.jurisdiction}</span>
                    </span>
                  </DropdownCheckboxItem>
                ))}
              </DropdownContent>
            </Dropdown>
          )}
        </div>
      )}
      {invalid && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-red-500">
          Enter a web address, such as https://www.example.gov/news.
        </p>
      )}
    </div>
  );
}
