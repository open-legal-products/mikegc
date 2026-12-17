// A file that arrives by email, Slack or Teams is whatever its sender made,
// and its name is the sender's too. Before MikeGC keeps one as a request's
// document it gets the checks an upload gets: a .docx is a Word package the
// isolated parser accepts, a .pdf starts as a PDF. One that fails is named in
// the request's "Not attached" note; the request itself is kept.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { automatedIntakeRpc, memoryDb, type MemoryDb } from "./memoryDb";
import { docxBomb, docxBytes, pdfBytes } from "./attachmentFixtures";

const mocks = vi.hoisted(() => ({
  createDocumentVersion: vi.fn(),
  uploadFile: vi.fn(),
  downloadFile: vi.fn(),
  deleteFileBestEffort: vi.fn(),
  enqueueConversion: vi.fn(),
  extractDocxBodyText: vi.fn(),
}));
vi.mock("../../documents/documents.service", () => ({
  createDocumentVersion: mocks.createDocumentVersion,
}));
vi.mock("../../../lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/storage")>()),
  uploadFile: mocks.uploadFile,
  downloadFile: mocks.downloadFile,
  deleteFileBestEffort: mocks.deleteFileBestEffort,
}));
vi.mock("../../../lib/queue/conversionQueue", () => ({
  enqueueConversion: mocks.enqueueConversion,
}));
// The reader preprocessing used on the worker. Nothing here may reach it.
vi.mock("../../../lib/docxTrackedChanges", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/docxTrackedChanges")>()),
  extractDocxBodyText: mocks.extractDocxBodyText,
}));
import { addDocuments } from "../intake.attachments";
import type { AttachmentCandidate, DocumentEntry } from "../intake.inboundPayload";

const org = "00000000-0000-4000-8000-000000000001";
const requestId = "00000000-0000-4000-8000-0000000000a1";
let memory: MemoryDb;

beforeEach(() => {
  vi.clearAllMocks();
  memory = memoryDb(
    { intake_requests: [{ id: requestId, org_id: org }], documents: [], intake_request_documents: [] },
    automatedIntakeRpc,
  );
  mocks.createDocumentVersion.mockImplementation(async (_db, version) => ({
    data: { id: version.id },
    error: null,
  }));
  mocks.uploadFile.mockResolvedValue(undefined);
});

/** Add one staged attachment the way the intake job does. */
async function add(name: string, bytes: ArrayBuffer) {
  const fileType = name.split(".").pop()!;
  const candidates: AttachmentCandidate[] = [
    { name, file_type: fileType, size: bytes.byteLength, key: "intake-inbound/staged/0", url: null, via: null },
  ];
  const documents: Record<string, DocumentEntry> = {};
  mocks.downloadFile.mockResolvedValue(bytes);
  const dropped = await addDocuments(memory.db, {
    orgId: org,
    requestId,
    candidates,
    chosen: [0],
    documents,
    save: async () => {},
    download: async () => "unreadable",
  });
  return { dropped, entry: documents["0"]! };
}

const kept = () => memory.rows("documents").filter((d) => d.status === "ready");

describe("an automated intake attachment", () => {
  it("is kept when it is the Word document or PDF its name says", async () => {
    expect((await add("nda.docx", await docxBytes())).dropped).toEqual([]);
    expect((await add("terms.pdf", pdfBytes())).dropped).toEqual([]);
    expect(kept()).toHaveLength(2);
    expect(mocks.uploadFile).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a .docx that is not a Word package", "notes.docx", async () => Uint8Array.from(Buffer.from("just some text")).buffer],
    ["a .docx that is a PDF", "renamed.docx", async () => pdfBytes()],
    ["a .pdf that is not a PDF", "invoice.pdf", async () => Uint8Array.from(Buffer.from("MZ\u0090\u0000 not a pdf")).buffer],
    ["a .pdf that is a Word package", "renamed.pdf", docxBytes],
  ])("refuses %s, and says so on the request", async (_what, name, bytes) => {
    const { dropped, entry } = await add(name, await bytes());
    expect(dropped).toEqual([{ name, reason: "unreadable" }]);
    expect(entry).toMatchObject({ done: true, dropped: "unreadable" });
    // Nothing was stored, made or marked ready, and nothing read it here.
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(mocks.createDocumentVersion).not.toHaveBeenCalled();
    expect(memory.rows("documents")).toHaveLength(0);
    expect(memory.rows("intake_request_documents")).toHaveLength(0);
    expect(mocks.extractDocxBodyText).not.toHaveBeenCalled();
  });

  it("refuses a small .docx whose document expands past the upload limit, in bounded time", async () => {
    // About 130 KB as it arrives; 128 MB once its main document is inflated.
    const bomb = await docxBomb(128);
    expect(bomb.byteLength).toBeLessThan(1024 * 1024);
    const started = performance.now();
    const { dropped } = await add("contract.docx", bomb);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(dropped).toEqual([{ name: "contract.docx", reason: "unreadable" }]);
    expect(mocks.uploadFile).not.toHaveBeenCalled();
    expect(memory.rows("documents")).toHaveLength(0);
    expect(mocks.extractDocxBodyText).not.toHaveBeenCalled();
  }, 60_000);
});
