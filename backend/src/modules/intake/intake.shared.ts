import { AppError } from "../../lib/appError";
import type { Db } from "../../lib/supabase";
import {
  failure,
  internalFailure,
  ok,
  type ServiceResult,
} from "../../lib/serviceResult";

export { dispatchDbJob as dispatchIntakeJob } from "../../lib/dbq/dispatch";
export { parseModelJson } from "../../lib/modelJson";

/** SQL owns live scope checks, transactions and replay. Never log input text. */
export async function intakeRpc<T>(
  db: Db,
  name: string,
  args: Record<string, unknown>,
): Promise<ServiceResult<T>> {
  for (let attempt = 0; ; attempt++) {
    const { data, error } = await db.rpc(name, args);
    if (!error) return ok(data as T);
    // PostgreSQL guarantees these transactions aborted. Reuse the exact command.
    if (["40P01", "40001"].includes(error.code) && attempt < 2) continue;
    if (error.code === "P0002")
      return failure("not_found", "Request not found.");
    if (error.code === "42501")
      return failure("forbidden", "You don't have permission for this action.");
    if (error.code === "P0004")
      return failure(
        "conflict",
        "This command belongs to requests that were deleted. Start a new request.",
        "intake_purged",
      );
    if (error.code === "P0001")
      return failure(
        "conflict",
        "This request changed. Reload it before trying again.",
        "intake_conflict",
      );
    // A reused command or request ID: the client must start a fresh attempt.
    if (error.code === "P0007" || error.code === "23505")
      return failure(
        "conflict",
        "This change was already sent with different details. Try again.",
        "intake_command_reused",
      );
    if (["22023", "23514", "22P02", "22007", "22008"].includes(error.code))
      return failure(
        "validation",
        "Check the request details and the selected member.",
      );
    // Postgres details can contain rejected request text, so the message
    // names only the function called (written in this module, never input)
    // and the code; the error itself stays the cause, which the Sentry
    // boundary reads only its SQLSTATE from (see asReportableError).
    return internalFailure(
      new AppError(
        "db.query_failed",
        `Intake database operation ${name} failed (${error.code ?? "unknown"})`,
        { cause: error, operation: name },
      ),
    );
  }
}
