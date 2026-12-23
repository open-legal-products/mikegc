import { useSearchParams } from "next/navigation";
import type {
  HorizonRelevance,
  HorizonScan,
  HorizonSharedTerms,
  HorizonSort,
} from "@mike/contracts";
import { rememberInAddress } from "./horizonRoutes";

export type HorizonFilters = {
  scan: string | null;
  relevance: HorizonRelevance | null;
  jurisdiction: string | null;
  topic: string | null;
  sort: HorizonSort;
};

/** Stands in the scan filter for what other people shared. */
export const SHARED_WITH_ME = "shared";

/** The feed's filters, which live in the page's address. */
export function useHorizonFilters(
  /** Null until the first read of each. */
  scans: HorizonScan[] | null,
  sharedTerms: HorizonSharedTerms | null,
) {
  const params = useSearchParams();
  const pick = <T extends string>(name: string, from: readonly T[]) =>
    from.find((option) => option === params.get(name)) ?? null;
  // An address can name what this workspace doesn't have: a deleted scan, or
  // one from the workspace just left. A filter the menus can't show is dropped,
  // once what says so is here.
  const offered = (name: string, values: string[] | null) =>
    values ? pick(name, values) : params.get(name);
  // Updates shared one at a time come from scans that can't be seen.
  const terms = (name: keyof HorizonSharedTerms) =>
    scans && sharedTerms
      ? [...new Set([...scans.flatMap((scan) => scan[name]), ...sharedTerms[name]])].sort()
      : null;
  const jurisdictions = terms("jurisdictions");
  const topics = terms("topics");
  const filters: HorizonFilters = {
    scan: pick("scan", [SHARED_WITH_ME]) ?? offered("scan", scans && scans.map((scan) => scan.id)),
    relevance: pick("relevance", ["high", "medium", "low"]),
    jurisdiction: offered("jurisdiction", jurisdictions),
    topic: offered("topic", topics),
    sort: pick("sort", ["relevance", "newest"]) ?? "found",
  };
  return {
    filters,
    /** What the jurisdiction and topic menus offer. */
    jurisdictions: jurisdictions ?? [],
    topics: topics ?? [],
    change: (patch: Partial<HorizonFilters>) =>
      rememberInAddress(patch.sort === "found" ? { sort: null } : patch),
  };
}
