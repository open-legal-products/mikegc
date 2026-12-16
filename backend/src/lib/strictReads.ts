import { AppError } from "./appError";
import type { Db } from "./supabase";

/**
 * A view of `db` on which a failed query throws instead of resolving with
 * `{ error }`.
 *
 * The access helpers (lib/access.ts and what they call) answer "no" when a
 * lookup fails. That is right for a request: a failed read must never grant
 * access, and the caller can simply ask again. It is wrong for background
 * work that acts on the refusal, such as the upload worker, which ends a
 * queued upload and deletes its bytes when the destination says no. Handing
 * those helpers this view keeps every one of them unchanged for requests
 * while making "the database did not answer" reach the worker as a failure
 * it retries, never as a verdict.
 *
 * Every builder the client returns is wrapped the same way, so the rule
 * holds for `from(...)` chains and `rpc(...)` alike, however the helper
 * awaits them.
 */
export function strictReads(db: Db): Db {
  return wrap(db) as Db;
}

function wrap<T extends object>(target: T): T {
  return new Proxy(target, {
    get(inner, property) {
      const value = Reflect.get(inner, property, inner) as unknown;
      if (typeof value !== "function") return value;
      if (property === "then") {
        return (
          onFulfilled?: (result: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) =>
          Promise.resolve(
            (value as (settle: (result: unknown) => unknown) => unknown).call(
              inner,
              (result: unknown) => result,
            ),
          )
            .then((result) => {
              const error = (result as { error?: unknown } | null)?.error;
              if (error) {
                throw new AppError(
                  "db.access_read_failed",
                  "access_lookup_failed",
                  { cause: error },
                );
              }
              return result;
            })
            .then(onFulfilled, onRejected);
      }
      return (...args: unknown[]) => {
        const result = (value as (...a: unknown[]) => unknown).apply(inner, args);
        return result !== null && typeof result === "object"
          ? wrap(result)
          : result;
      };
    },
  });
}
