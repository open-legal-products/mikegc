export const HORIZON_PATH = "/horizon";
export const HORIZON_SCANS_PATH = `${HORIZON_PATH}?tab=scans`;
export const horizonScanHref = (id: string) =>
  `${HORIZON_PATH}/scans/${encodeURIComponent(id)}`;
export const horizonUpdateHref = (id: string) =>
  `${HORIZON_PATH}/updates/${encodeURIComponent(id)}`;

/**
 * Keeps a list's search and filters in its address, without a navigation, so
 * that coming back from a page opened from it restores them.
 */
export function rememberInAddress(settings: Record<string, string | null>) {
  const params = new URLSearchParams(window.location.search);
  for (const [name, value] of Object.entries(settings)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  const query = params.toString();
  if (query === window.location.search.slice(1)) return;
  window.history.replaceState(null, "", `${window.location.pathname}${query && `?${query}`}`);
}
