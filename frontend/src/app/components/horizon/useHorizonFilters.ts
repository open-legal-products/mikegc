import { useSearchParams } from "next/navigation";
import type { HorizonRelevance, HorizonScan, HorizonSort } from "@mike/contracts";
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
export function useHorizonFilters(scans: HorizonScan[] | null) {
  const params = useSearchParams();
  const pick = <T extends string>(name: string, from: readonly T[]) =>
    from.find((option) => option === params.get(name)) ?? null;
  // An address can name what this workspace doesn't have: a deleted scan, or
  // one from the workspace just left. A filter the menus can't show is dropped,
  // once the scans that say so are here.
  const offered = (name: string, from: (scan: HorizonScan) => string[]) =>
    scans ? pick(name, scans.flatMap(from)) : params.get(name);
  const filters: HorizonFilters = {
    scan: pick("scan", [SHARED_WITH_ME]) ?? offered("scan", (scan) => [scan.id]),
    relevance: pick("relevance", ["high", "medium", "low"]),
    jurisdiction: offered("jurisdiction", (scan) => scan.jurisdictions),
    topic: offered("topic", (scan) => scan.topics),
    sort: pick("sort", ["relevance", "newest"]) ?? "found",
  };
  return {
    filters,
    change: (patch: Partial<HorizonFilters>) =>
      rememberInAddress(patch.sort === "found" ? { sort: null } : patch),
  };
}
