// Preprocessing reads a request's Word documents on the job worker every
// organization shares, and such a document may have arrived by email or
// chat. Its text is read in the isolated parser, never in the worker.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../../../lib/supabase";

const mocks = vi.hoisted(() => ({
  downloadFile: vi.fn(),
  extractDocxBodyText: vi.fn(),
  extract: vi.fn(),
}));
vi.mock("../../../lib/storage", () => ({ downloadFile: mocks.downloadFile }));
vi.mock("../../../lib/docxTrackedChanges", () => ({
  extractDocxBodyText: mocks.extractDocxBodyText,
}));
vi.mock("../documents.trackedEdits", () => ({ writeTrackedEdits: vi.fn() }));
vi.mock("../../../lib/extraction/isolated", () => ({
  withBackgroundExtraction: (_options: unknown, work: (extract: unknown) => unknown) =>
    work(mocks.extract),
}));
import { ExtractionParseError } from "../../../lib/extraction/failure";
import { ExtractionLimitError } from "../../../lib/extraction/limits";
import { readOrgDocumentText } from "../documents.system";

const doc = {
  id: "doc",
  filename: "nda.docx",
  isDocx: true,
  version: { id: "v1", storagePath: "path" },
  versionCount: 1,
};
const db = {} as Db;
const bytes = new Uint8Array([80, 75, 3, 4]).buffer;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.downloadFile.mockResolvedValue(bytes);
});

describe("reading an organization's Word document for a job", () => {
  it("reads it in the isolated parser, not in the worker", async () => {
    mocks.extract.mockResolvedValue("The term is five years.");
    expect(await readOrgDocumentText(db, doc)).toEqual({
      status: "ready",
      text: "The term is five years.",
    });
    expect(mocks.extract).toHaveBeenCalledWith("docxText", bytes);
    expect(mocks.extractDocxBodyText).not.toHaveBeenCalled();
  });

  it.each([
    ["exhausts the parser's memory or deadline", new ExtractionLimitError("parser memory budget exceeded")],
    ["is refused by the parser", new ExtractionParseError("extraction.parse_failed", "corrupt")],
  ])("leaves one that %s unread, without failing the job", async (_what, error) => {
    mocks.extract.mockRejectedValue(error);
    expect(await readOrgDocumentText(db, doc)).toEqual({ status: "unavailable" });
    expect(mocks.extractDocxBodyText).not.toHaveBeenCalled();
  });

  it("lets a parser that failed for its own reasons fail the attempt, to be retried", async () => {
    mocks.extract.mockRejectedValue(new Error("parser exited"));
    await expect(readOrgDocumentText(db, doc)).rejects.toThrow("parser exited");
  });
});
