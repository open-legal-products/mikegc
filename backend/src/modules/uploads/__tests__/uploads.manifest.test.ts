import { describe, expect, it } from "vitest";

import { AppError } from "../../../lib/appError";
import { diagnosticErrorTags } from "../../../lib/observability/sentryPrivacy";
import {
  MAX_UPLOAD_SIZE_BYTES,
  MAX_UPLOAD_SESSION_FILES,
  MAX_UPLOAD_SESSION_TOTAL_BYTES,
  parseUploadSessionRequest,
  UploadSessionValidationError,
} from "../uploads.manifest";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";

function documentRequest(fileCount: number, sizeBytes = 1024) {
  return {
    purpose: "document_create",
    destination: { scope: "standalone" },
    files: Array.from({ length: fileCount }, (_, index) => ({
      client_id: `file-${index}`,
      filename: `contract-${index}.pdf`,
      size_bytes: sizeBytes,
    })),
  };
}

function refusal(value: unknown): UploadSessionValidationError {
  try {
    parseUploadSessionRequest(value, USER_ID, SESSION_ID);
  } catch (error) {
    if (error instanceof UploadSessionValidationError) return error;
    throw error;
  }
  throw new Error("expected the manifest to be refused");
}

describe("parseUploadSessionRequest", () => {
  it("accepts an intake request destination without folders", () => {
    const destination = {
      scope: "intake",
      org_id: USER_ID,
      request_id: SESSION_ID,
    };
    const request = { ...documentRequest(2), destination };
    expect(
      parseUploadSessionRequest(request, USER_ID, SESSION_ID).destination,
    ).toEqual(destination);
    // Personal names the uploader's own workspace.
    const personal = { ...destination, org_id: "personal" };
    expect(
      parseUploadSessionRequest(
        { ...request, destination: personal },
        USER_ID,
        SESSION_ID,
      ).destination,
    ).toEqual(personal);
    // Documents added with a note name it.
    const withNote = { ...destination, message_id: USER_ID };
    expect(
      parseUploadSessionRequest(
        { ...request, destination: withNote },
        USER_ID,
        SESSION_ID,
      ).destination,
    ).toEqual(withNote);
    for (const invalid of [
      { ...request, destination: { scope: "intake", org_id: USER_ID } },
      { ...request, destination: { ...destination, message_id: "note" } },
      { ...request, destination: { ...destination, org_id: "team" } },
      {
        ...request,
        files: [{ ...request.files[0], folder_id: SESSION_ID }],
      },
    ])
      expect(() =>
        parseUploadSessionRequest(invalid, USER_ID, SESSION_ID),
      ).toThrow(UploadSessionValidationError);
  });

  it("accepts an explicit PDF-generation opt-out for replacements and rejects non-booleans", () => {
    const request = {
      purpose: "document_version_replace",
      destination: { document_id: USER_ID, version_id: SESSION_ID, generate_pdf: false },
      files: [{ ...documentRequest(1).files[0], filename: "contract.docx" }],
    };
    expect(parseUploadSessionRequest(request, USER_ID, SESSION_ID).destination).toMatchObject({ generate_pdf: false });
    expect(() => parseUploadSessionRequest({ ...request, destination: { ...request.destination, generate_pdf: "false" } }, USER_ID, SESSION_ID)).toThrow(UploadSessionValidationError);
  });
  it("accepts a SHA-256 precondition for editor saves and rejects malformed hashes", () => {
    const request = {
      purpose: "document_version_replace",
      destination: { document_id: USER_ID, version_id: SESSION_ID, expected_content_sha256: "a".repeat(64) },
      files: documentRequest(1).files,
    };
    expect(parseUploadSessionRequest(request, USER_ID, SESSION_ID).destination).toMatchObject({ expected_content_sha256: "a".repeat(64) });
    expect(() => parseUploadSessionRequest({ ...request, destination: { ...request.destination, expected_content_sha256: "bad" } }, USER_ID, SESSION_ID)).toThrow(UploadSessionValidationError);
  });
  it("accepts exactly 50 files and derives server-owned storage metadata", () => {
    const result = parseUploadSessionRequest(
      documentRequest(MAX_UPLOAD_SESSION_FILES),
      USER_ID,
      SESSION_ID,
    );

    expect(result.files).toHaveLength(50);
    expect(result.expected_total_bytes).toBe(50 * 1024);
    expect(result.files[0]).toMatchObject({
      file_type: "pdf",
      content_type: "application/pdf",
    });
    expect(result.files[0].staging_storage_path).toContain(
      `upload-sessions/${USER_ID}/${SESSION_ID}/`,
    );
    expect(result.files[0].staging_storage_path).not.toContain(
      "contract-0.pdf",
    );
  });

  it("rejects a 51-file manifest before issuing upload URLs", () => {
    expect(() =>
      parseUploadSessionRequest(
        documentRequest(MAX_UPLOAD_SESSION_FILES + 1),
        USER_ID,
        SESSION_ID,
      ),
    ).toThrow(UploadSessionValidationError);
  });

  it("rejects a file over the individual 100 MB limit", () => {
    expect(() =>
      parseUploadSessionRequest(
        documentRequest(1, MAX_UPLOAD_SIZE_BYTES + 1),
        USER_ID,
        SESSION_ID,
      ),
    ).toThrow(UploadSessionValidationError);
  });

  it("rejects a batch over the 2 GB aggregate limit", () => {
    const fileCount =
      Math.floor(MAX_UPLOAD_SESSION_TOTAL_BYTES / MAX_UPLOAD_SIZE_BYTES) + 1;
    expect(() =>
      parseUploadSessionRequest(
        documentRequest(fileCount, MAX_UPLOAD_SIZE_BYTES),
        USER_ID,
        SESSION_ID,
      ),
    ).toThrow("2 GB total size limit");
  });

  it("requires a single file for version and replacement operations", () => {
    expect(() =>
      parseUploadSessionRequest(
        {
          purpose: "document_version_create",
          destination: {
            document_id: "33333333-3333-4333-8333-333333333333",
          },
          files: documentRequest(2).files,
        },
        USER_ID,
        SESSION_ID,
      ),
    ).toThrow(UploadSessionValidationError);
  });

  it("keeps legacy skill asset batches compatible while reserving one resource per file", () => {
    const result = parseUploadSessionRequest(
      {
        purpose: "skill_reference_create",
        destination: {
          skill_id: "33333333-3333-4333-8333-333333333333",
        },
        files: documentRequest(3).files,
      },
      USER_ID,
      SESSION_ID,
    );

    expect(result.files).toHaveLength(3);
    expect(new Set(result.files.map((file) => file.resource_id)).size).toBe(3);
  });

  it("rejects duplicate client IDs and unknown file metadata", () => {
    expect(() =>
      parseUploadSessionRequest(
        {
          ...documentRequest(2),
          files: [
            { client_id: "same", filename: "a.pdf", size_bytes: 1 },
            { client_id: "same", filename: "b.pdf", size_bytes: 1 },
          ],
        },
        USER_ID,
        SESSION_ID,
      ),
    ).toThrow("client_id values must be unique");

    expect(() =>
      parseUploadSessionRequest(
        {
          ...documentRequest(1),
          files: [
            {
              client_id: "folder-file",
              filename: "contract.pdf",
              relative_path: "Matter/../contract.pdf",
              size_bytes: 1,
            },
          ],
        },
        USER_ID,
        SESSION_ID,
      ),
    ).toThrow("Unrecognized key");
  });

  it("refuses an empty file with its own code and a sentence that names it", () => {
    const refused = refusal({
      ...documentRequest(1),
      files: [{ client_id: "blank", filename: "blank.pdf", size_bytes: 0 }],
    });
    expect(refused.status).toBe(400);
    expect(refused.code).toBe("upload_file_empty");
    expect(refused.detail).toBe("blank.pdf is empty. Choose a file that has content.");
  });

  it("answers an oversized file with the limit, not the validator's words", () => {
    const refused = refusal(documentRequest(1, MAX_UPLOAD_SIZE_BYTES + 1));
    expect(refused.status).toBe(413);
    expect(refused.code).toBe("upload_file_too_large");
    expect(refused.detail).toBe("Each uploaded file must be 100 MB or smaller.");
  });

  // The route sends `detail` to the client, which shows a 4xx detail as
  // written. Schema and protocol failures are a client bug the user cannot
  // fix, so they get one fixed sentence, never zod's text.
  it("never puts validator or protocol text in the detail", () => {
    const one = documentRequest(1).files[0]!;
    const malformed: unknown[] = [
      null,
      { ...documentRequest(1), purpose: "unknown" },
      { ...documentRequest(1), destination: { scope: "project", project_id: "x" } },
      { ...documentRequest(1), files: [] },
      { ...documentRequest(1), files: [{ ...one, size_bytes: -1 }] },
      { ...documentRequest(1), files: [{ ...one, size_bytes: 1.5 }] },
      { ...documentRequest(1), files: [{ ...one, size_bytes: "10" }] },
      { ...documentRequest(1), files: [{ ...one, relative_path: "x" }] },
      { ...documentRequest(1), files: [{ ...one, client_id: "" }] },
      { ...documentRequest(1), files: [one, { ...one, filename: "b.pdf" }] },
      { ...documentRequest(1), files: [{ ...one, folder_id: USER_ID }], destination: { scope: "standalone" } },
      { ...documentRequest(MAX_UPLOAD_SESSION_FILES + 1) },
    ];
    for (const value of malformed) {
      const refused = refusal(value);
      expect(refused.code).toBe("invalid_upload_session");
      expect(refused.detail).toBe(
        "This upload could not be started. Refresh the page and try again.",
      );
    }
  });

  it("says what is wrong with a file name the user can rename", () => {
    const one = documentRequest(1).files[0]!;
    for (const filename of ["", "a/b.pdf", `${"x".repeat(300)}.pdf`]) {
      const refused = refusal({ ...documentRequest(1), files: [{ ...one, filename }] });
      expect(refused.code).toBe("invalid_upload_session");
      expect(refused.detail).toBe(
        "A file name can't be used. Rename the file and try again.",
      );
    }
  });

  it("keeps the allowed-type list for an unsupported file type", () => {
    const refused = refusal({
      ...documentRequest(1),
      files: [{ client_id: "t", filename: "notes.txt", size_bytes: 1 }],
    });
    expect(refused.code).toBe("invalid_upload_session");
    expect(refused.detail).toMatch(/^Unsupported file type: txt\. Allowed: /);
  });

  it("names the batch limit when the batch is too large", () => {
    const refused = refusal(documentRequest(21, MAX_UPLOAD_SIZE_BYTES));
    expect(refused.status).toBe(413);
    expect(refused.code).toBe("upload_batch_too_large");
    expect(refused.detail).toBe("An upload batch must be 2 GB or smaller.");
  });

  it("rejects path separators and control characters in display filenames", () => {
    for (const filename of ["folder/contract.pdf", "folder\\contract.pdf", "bad\u0000name.pdf"]) {
      expect(() =>
        parseUploadSessionRequest(
          {
            ...documentRequest(1),
            files: [{ client_id: "unsafe", filename, size_bytes: 1 }],
          },
          USER_ID,
          SESSION_ID,
        ),
      ).toThrow("filename is invalid");
    }
  });

  // A document uploaded on its own belongs to the workspace it is uploaded
  // in: the manifest names that organization, and its absence is Personal.
  it.each([
    ["a standalone document", { scope: "standalone" }],
    ["a library document", { scope: "library", library_kind: "file" }],
  ])("lets %s name the organization it is uploaded in", (_label, destination) => {
    const parsed = parseUploadSessionRequest(
      { ...documentRequest(1), destination: { ...destination, org_id: SESSION_ID } },
      USER_ID,
      SESSION_ID,
    );
    expect(parsed.destination).toMatchObject({ org_id: SESSION_ID });
    // ... or leave it out, or say null, for Personal.
    for (const personal of [{}, { org_id: null }]) {
      expect(() =>
        parseUploadSessionRequest(
          { ...documentRequest(1), destination: { ...destination, ...personal } },
          USER_ID,
          SESSION_ID,
        ),
      ).not.toThrow();
    }
  });

  it("rejects an organization that is not an id, and one named for a project upload", () => {
    expect(() =>
      parseUploadSessionRequest(
        { ...documentRequest(1), destination: { scope: "standalone", org_id: "acme" } },
        USER_ID,
        SESSION_ID,
      ),
    ).toThrow(UploadSessionValidationError);
    // A project decides for what is uploaded into it.
    expect(() =>
      parseUploadSessionRequest(
        {
          ...documentRequest(1),
          destination: { scope: "project", project_id: USER_ID, org_id: SESSION_ID },
        },
        USER_ID,
        SESSION_ID,
      ),
    ).toThrow(UploadSessionValidationError);
  });
});

// A refused manifest is an AppError: should one ever escape the route's
// 4xx mapping, Sentry sees the kind, not "Error: <the user's filename>".
// The HTTP status and client code the route answers with are unchanged.
describe("UploadSessionValidationError", () => {
  it("is an AppError named upload.session_invalid that keeps its status and code", () => {
    const refused = new UploadSessionValidationError("PRIVATE_NAME.docx is too large", {
      status: 413,
      code: "upload_file_too_large",
    });
    expect(refused).toBeInstanceOf(AppError);
    expect(refused).toBeInstanceOf(UploadSessionValidationError);
    expect(refused.name).toBe("UploadSessionValidationError");
    expect(refused.status).toBe(413);
    expect(refused.code).toBe("upload_file_too_large");
    expect(refused.message).toContain("PRIVATE_NAME.docx");
    // The kind is what names the event; the boundary also reads `status`
    // (as it does for every error that carries one) but never the message.
    expect(diagnosticErrorTags(refused)).toMatchObject({
      error_kind: "upload.session_invalid",
    });
    expect(JSON.stringify(diagnosticErrorTags(refused))).not.toContain("PRIVATE_NAME");
  });

  it("defaults to 400 invalid_upload_session", () => {
    const refused = new UploadSessionValidationError("bad manifest");
    expect(refused.status).toBe(400);
    expect(refused.code).toBe("invalid_upload_session");
    expect(refused.kind).toBe("upload.session_invalid");
  });

  it("is what the parser throws", () => {
    let thrown: unknown;
    try {
      parseUploadSessionRequest(documentRequest(MAX_UPLOAD_SESSION_FILES + 1), USER_ID, SESSION_ID);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(UploadSessionValidationError);
    expect(diagnosticErrorTags(thrown)).toMatchObject({ error_kind: "upload.session_invalid" });
  });
});
