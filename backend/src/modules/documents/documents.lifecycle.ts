import { processDocumentTextInline } from "./documents.indexing";
import { safeError } from "../../lib/safeError";
import { logError } from "../../lib/log";
import {
  captureInlineVersionUpdateCleanup,
  completeInlineDocumentCleanup,
} from "./documents.cleanupJobs";
import { type Db } from "../../lib/supabase";

export type NewDocumentVersion = {
  id?: string;
  document_id: string;
  storage_path: string;
  pdf_storage_path?: string | null;
  source: string;
  version_number?: number | null;
  filename: string;
  file_type?: string | null;
  size_bytes?: number | null;
  page_count?: number | null;
  textless_page_count?: number | null;
  content_sha256?: string | null;
};

export type DocumentVersionRecord = NewDocumentVersion & {
  id: string;
  version_number: number;
  created_at: string;
  deleted_at: string | null;
};

/**
 * Trusted persistence operation. The caller must authorize the destination
 * (and independently authorize any copy source). Upload workers use their
 * validated session destination; chat tools use their authorized document
 * store. Number allocation, insertion and activation share one transaction.
 * A stable id makes retries idempotent without overwriting newer work.
 */
export async function createDocumentVersion(
  db: Db,
  version: NewDocumentVersion,
  options: { activate?: boolean } = {},
) {
  const { document_id, ...metadata } = version;
  const { data, error } = await db.rpc("create_document_version", {
    p_document_id: document_id,
    p_version: metadata,
    p_activate: options.activate !== false,
  });
  if (!error && data?.id) await processDocumentTextInline(db, [data.id]).catch((err) => logError("document-text", safeError(err)));
  return { data: data as DocumentVersionRecord | null, error };
}

/** All versions and active pointers commit together, or none do. */
export async function createDocumentVersions(
  db: Db,
  versions: NewDocumentVersion[],
) {
  const { data, error } = await db.rpc("create_document_versions", {
    p_versions: versions,
  });
  if (!error && data?.length) await processDocumentTextInline(db, data.map((row: DocumentVersionRecord) => row.id)).catch((err) => logError("document-text", safeError(err)));
  return { data: data as DocumentVersionRecord[] | null, error };
}

/** Call after dependent edit rows are persisted. Reject stale/deleted targets. */
export async function activateDocumentVersion(
  db: Db,
  documentId: string,
  versionId: string,
) {
  const { data, error } = await db.rpc("activate_document_version", {
    p_document_id: documentId,
    p_version_id: versionId,
  });
  return { activated: data === true, error };
}

export type DocumentVersionPatch = Partial<
  Omit<NewDocumentVersion, "id" | "document_id" | "source" | "version_number">
> & {
  content_sha256?: string | null;
  created_at?: string;
};

/** Only live versions within the authorized document can be replaced. */
export async function updateDocumentVersion(
  db: Db,
  documentId: string,
  versionId: string,
  patch: DocumentVersionPatch,
  options: { expectedStoragePath?: string; expectedContentSha256?: string | null } = {},
) {
  const keys = await captureInlineVersionUpdateCleanup(
    db,
    documentId,
    versionId,
    patch,
  );
  let query = db
    .from("document_versions")
    .update(patch)
    .eq("id", versionId)
    .eq("document_id", documentId)
    .is("deleted_at", null);
  if (options.expectedStoragePath !== undefined)
    query = query.eq("storage_path", options.expectedStoragePath);
  if (options.expectedContentSha256 !== undefined)
    query = options.expectedContentSha256 === null
      ? query.is("content_sha256", null)
      : query.eq("content_sha256", options.expectedContentSha256);
  const result = await query
    .select(
      "id, version_number, source, created_at, filename, file_type, size_bytes, page_count, textless_page_count",
    )
    .maybeSingle();
  if (!result.error && result.data)
    await completeInlineDocumentCleanup(db, keys);
  if (!result.error && result.data && ("storage_path" in patch || "content_sha256" in patch || "file_type" in patch)) await processDocumentTextInline(db, [versionId]).catch((err) => logError("document-text", safeError(err)));
  return result;
}

/**
 * A queued upload's write to an intake attachment. The session was authorized
 * before the file was copied and converted, and the request can be resolved
 * or cancelled, or the uploader removed, while that runs. The two functions
 * below write through SQL that asks the intake rule again under the locks
 * request commands take, in the same transaction as the write, and report
 * `refused` (with nothing written) when the answer has become no.
 */
type IntakeUploadOutcome = { refused?: boolean; version?: unknown } | null;

/**
 * createDocumentVersion for the upload worker's intake writes. A document's
 * first version (`newAttachment`) needs the uploader to still be able to read
 * the request, which accepts documents in any state (they are added with a
 * resolution); a further version needs the request open.
 */
export async function createIntakeUploadVersion(
  db: Db,
  actorId: string,
  version: NewDocumentVersion,
  options: { newAttachment?: boolean } = {},
) {
  const { document_id, ...metadata } = version;
  const { data: outcome, error } = await db.rpc("create_intake_upload_version", {
    p_actor: actorId,
    p_document: document_id,
    p_version: metadata,
    p_require_open: !options.newAttachment,
  });
  const data = ((outcome as IntakeUploadOutcome)?.version ?? null) as DocumentVersionRecord | null;
  if (!error && data?.id) await processDocumentTextInline(db, [data.id]).catch((err) => logError("document-text", safeError(err)));
  return { data, error, refused: !error && (outcome as IntakeUploadOutcome)?.refused === true };
}

/**
 * updateDocumentVersion for the upload worker's editor save over an intake
 * attachment's version. `expected`, when given, is both the storage path and
 * the checksum the save was based on; no match returns no data, as there.
 */
export async function replaceIntakeUploadVersion(
  db: Db,
  actorId: string,
  documentId: string,
  versionId: string,
  patch: DocumentVersionPatch,
  expected?: { storagePath: string; contentSha256: string | null },
) {
  const keys = await captureInlineVersionUpdateCleanup(db, documentId, versionId, patch);
  const { data: outcome, error } = await db.rpc("replace_intake_upload_version", {
    p_actor: actorId,
    p_document: documentId,
    p_version: versionId,
    p_patch: patch,
    p_check_expected: expected !== undefined,
    p_expected_storage_path: expected?.storagePath ?? null,
    p_expected_content_sha256: expected?.contentSha256 ?? null,
  });
  const data = ((outcome as IntakeUploadOutcome)?.version ?? null) as Pick<
    DocumentVersionRecord,
    | "id" | "version_number" | "source" | "created_at" | "filename"
    | "file_type" | "size_bytes" | "page_count" | "textless_page_count"
  > | null;
  if (!error && data) {
    await completeInlineDocumentCleanup(db, keys);
    if ("storage_path" in patch || "content_sha256" in patch || "file_type" in patch) await processDocumentTextInline(db, [versionId]).catch((err) => logError("document-text", safeError(err)));
  }
  return { data, error, refused: !error && (outcome as IntakeUploadOutcome)?.refused === true };
}

/** All intake edits and the active pointer commit under request lifecycle locks. */
export async function createIntakeDocumentEdits(db: Db, args: {
  orgId: string; requestId: string; requestVersion: number;
  documentId: string; expectedVersion: string;
  version: Omit<NewDocumentVersion, "document_id">;
  edits: Record<string, unknown>[];
}) {
  const result = await db.rpc("create_intake_document_edits", {
    p_org: args.orgId, p_request: args.requestId, p_request_version: args.requestVersion,
    p_document: args.documentId, p_expected_version: args.expectedVersion,
    p_version: args.version, p_edits: args.edits,
  });
  if (!result.error && result.data?.version?.id)
    await processDocumentTextInline(db, [result.data.version.id]).catch(err => logError("document-text", safeError(err)));
  return result;
}
