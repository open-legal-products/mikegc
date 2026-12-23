import { useCallback, useEffect, useState } from "react";
import { describeError, userFacingApiError } from "@/app/lib/userFacingError";

/** Loads what a page shows, and reads it again on request. */
export function useHorizonItem<T>(
  /** Must keep its identity between renders. */
  read: (signal: AbortSignal) => Promise<T>,
  failure: string,
) {
  const [item, setItem] = useState<T | null>(null);
  const [problem, setProblem] = useState<{ missing: boolean; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** Counts reads that have been answered, whether or not they worked. */
  const [looks, setLooks] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    read(controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return;
        setItem(next);
        setProblem(null);
        setLooks((n) => n + 1);
      },
      (error) => {
        if (controller.signal.aborted) return;
        const missing = describeError(error).kind === "not_found";
        // Deleted, or no longer theirs. After any other failure what was
        // loaded is still the best there is to show.
        if (missing) setItem(null);
        setProblem({
          missing,
          message: userFacingApiError(error, failure),
        });
        setLooks((n) => n + 1);
      },
    );
    return () => controller.abort();
  }, [read, failure, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { item, setItem, problem, looks, reload };
}
