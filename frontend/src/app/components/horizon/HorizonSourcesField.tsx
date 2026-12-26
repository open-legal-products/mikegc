"use client";

import { useEffect, useId, useState } from "react";
import type { HorizonCatalogueSource, HorizonSource } from "@mike/contracts";
import {
  Dropdown,
  DropdownCheckboxItem,
  DropdownContent,
  DropdownTrigger,
  LIQUID_GLASS_SUBTLE_CLASS,
  PillButtonUI,
} from "@mike/ui";
import { FieldLabel } from "@/app/components/ui/form-field";
import { listHorizonSources } from "@/app/lib/mikeApi";
import { HorizonSourcePill } from "./HorizonSourcePill";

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
  flat = false,
}: {
  value: HorizonSource[];
  onChange: (value: HorizonSource[]) => void;
  disabled: boolean;
  /** A flat grey input, for a page's white card. */
  flat?: boolean;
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
        <ul aria-label="Sources" className="mb-2 flex flex-wrap gap-1.5">
          {value.map((source) => (
            <li key={source.url} className="max-w-full">
              <HorizonSourcePill
                source={source}
                onRemove={disabled ? undefined : () => remove(source.url)}
              />
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`flex min-w-0 flex-[1_1_14rem] items-center overflow-hidden transition-colors focus-within:ring-2 ${
              flat
                ? "rounded-lg bg-gray-100 focus-within:ring-gray-300/45"
                : `rounded-xl ${LIQUID_GLASS_SUBTLE_CLASS} focus-within:ring-blue-500/40 focus-within:ring-offset-2`
            }`}
          >
            <input
              id={id}
              value={address}
              placeholder="Add a news page or feed address"
              className="h-10 min-w-0 flex-1 bg-transparent pl-3 text-sm text-gray-700 outline-none placeholder:text-gray-400"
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
            <button
              type="button"
              disabled={!address.trim()}
              onClick={add}
              className="h-10 shrink-0 rounded-r-xl pl-3 pr-4 text-xs font-medium text-blue-600 transition-colors hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500/40 disabled:cursor-not-allowed disabled:text-gray-300"
            >
              Add
            </button>
          </div>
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
