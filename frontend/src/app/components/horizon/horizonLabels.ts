import type {
  HorizonFrequency,
  HorizonKind,
  HorizonRelevance,
  HorizonRunError,
  HorizonScan,
} from "@mike/contracts";

/** A change to what one person has done with an update. */
export type UpdateMark = { read?: boolean; saved?: boolean; dismissed?: boolean };

/** Names a mark that couldn't be made, for the failure notice. */
export const markAction = (state: UpdateMark) =>
  state.saved ? "save the update" : state.dismissed ? "dismiss the update" : "change the update";

export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** How often a scan that is running is looked at again. */
export const RUNNING_POLL_MS = 10_000;

/** Whether every word searched for is somewhere in a scan, in any order. */
export function scanMatches(scan: HorizonScan, search: string) {
  const text = [
    scan.name,
    scan.intent,
    ...scan.jurisdictions,
    ...scan.topics,
    ...scan.industries,
    ...scan.sources.map((source) => source.name),
  ]
    .join(" ")
    .toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export const RELEVANCE_LABELS: Record<HorizonRelevance, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};
export const RELEVANCE_DOT_CLASS: Record<HorizonRelevance, string> = {
  high: "bg-red-500",
  medium: "bg-amber-500",
  low: "bg-gray-400",
};

export const KIND_LABELS: Record<HorizonKind, string> = {
  legislation: "Legislation",
  regulation: "Regulation",
  guidance: "Guidance",
  consultation: "Consultation",
  enforcement: "Enforcement",
  case: "Case",
  other: "Other",
};

export const FREQUENCY_LABELS: Record<HorizonFrequency, string> = {
  hourly: "Every hour",
  daily: "Every day",
  weekly: "Every week",
};

const RUN_ERRORS: Record<HorizonRunError, string> = {
  no_model:
    "There was no AI model to run it with. Send a message in Assistant, or choose a tabular review model in Settings, then run it again.",
  model_refused:
    "The AI provider refused the request. Check the API key, its credits and the model in Settings, then run it again.",
  owner_left:
    "The person who ran this scan has left the organization. An owner or admin can resume it to take it over.",
  nothing_readable:
    "None of its sources could be read. Check the addresses, or add other sources.",
  timed_out:
    "It ran out of time. What it found is saved, and the next run carries on from there.",
  failed: "Something went wrong. It will try again at its next run.",
};

/** What a person should know about a scan's last run, or null when it went well. */
export function runProblem(scan: HorizonScan): string | null {
  if (!scan.last_error) return null;
  if (
    scan.last_error === "nothing_readable" &&
    scan.search_web &&
    scan.last_run?.web_search === "off"
  )
    return `${scan.sources.length ? "None of its sources could be read, and web" : "Web"} search is off in Settings for the model it uses. Turn it on, or add sources that can be read.`;
  return RUN_ERRORS[scan.last_error];
}

export const isRunning = (scan: HorizonScan) => scan.run_state !== "idle";

/** A scan's state in a word or two, with the colour of its dot. */
export function scanStatus(scan: HorizonScan): { label: string; dot: string } {
  if (scan.run_state === "running") return { label: "Scanning", dot: "bg-blue-500" };
  if (scan.run_state === "queued") return { label: "Starting", dot: "bg-blue-500" };
  if (scan.last_error) return { label: "Needs attention", dot: "bg-red-500" };
  if (scan.status === "paused") return { label: "Paused", dot: "bg-gray-400" };
  return { label: "Active", dot: "bg-emerald-500" };
}

/** A stored calendar date as itself, whatever the viewer's timezone. */
export function formatHorizonDay(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatHorizonTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}
