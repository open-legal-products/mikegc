import { useEffect } from "react";
import { notifyInfo } from "@/app/lib/userFacingError";

/** Asks views with unsaved input whether the app may navigate. */
export function mayNavigate(): boolean {
  return window.dispatchEvent(
    new Event("mike:before-navigation", { cancelable: true }),
  );
}

/** Views with unsaved input can cancel a shell navigation before it starts. */
export function pushWithDraftGuard(
  router: { push: (href: string) => void },
  href: string,
): boolean {
  if (!mayNavigate()) return false;
  router.push(href);
  return true;
}

/**
 * Keeps what was typed from being dropped by leaving. The browser asks before
 * a reload or a closed tab; the app's own navigation and workspace switch are
 * held back, with a word on why, until the changes are saved or discarded.
 */
export function useUnsavedGuard(dirty: boolean, notice: string) {
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    const hold = (event: Event) => {
      event.preventDefault();
      notifyInfo(notice);
    };
    window.addEventListener("beforeunload", guard);
    window.addEventListener("mike:before-navigation", hold);
    window.addEventListener("mike:before-workspace-change", hold);
    return () => {
      window.removeEventListener("beforeunload", guard);
      window.removeEventListener("mike:before-navigation", hold);
      window.removeEventListener("mike:before-workspace-change", hold);
    };
  }, [dirty, notice]);
}
