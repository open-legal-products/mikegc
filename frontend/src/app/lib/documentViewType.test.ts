import { describe, expect, it } from "vitest";

import {
  fileTypeForVersion,
  resolveDocumentViewType,
  resolvePanelDocumentType,
} from "./documentViewType";

describe("resolveDocumentViewType", () => {
  it.each([
    ["contract.docx", null, "docx"],
    ["contract.doc", null, "pdf"],
    ["model.xlsx", null, "spreadsheet"],
    ["model.xlsm", null, "spreadsheet"],
    ["model.xls", null, "spreadsheet"],
    ["filing.pdf", null, "pdf"],
    ["deck.pptx", null, "presentation"],
    ["deck.ppt", null, "pdf"],
    ["unknown.bin", null, "pdf"],
    [null, "spreadsheet", "spreadsheet"],
    [null, "application/vnd.ms-excel", "spreadsheet"],
    [null, "application/msword", "pdf"],
    [
      null,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "docx",
    ],
    [
      null,
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "presentation",
    ],
    [null, "application/vnd.ms-powerpoint", "pdf"],
    [null, "pptx", "presentation"],
    [null, "ppt", "pdf"],
    // The wire calls a presentation "pdf"; its title says what it is.
    ["deck.pptx", "pdf", "presentation"],
    ["deck.ppt", "pdf", "pdf"],
    ["deck.pptx", "ppt", "pdf"],
    [null, "application/pdf", "pdf"],
  ] as const)(
    "resolves filename %s and file type %s to %s",
    (filename, fileType, expected) => {
      expect(resolveDocumentViewType({ filename, fileType })).toBe(expected);
    },
  );

  it("allows a caller to override the legacy Word viewer", () => {
    expect(
      resolveDocumentViewType({
        filename: "contract.doc",
        legacyDocViewType: "docx",
      }),
    ).toBe("docx");
  });

  it("always opens Word documents in the DOCX editor", () => {
    // A stored PDF rendition (from before EigenPal) no longer decides.
    expect(
      resolveDocumentViewType({ filename: "contract.docx", fileType: "docx" }),
    ).toBe("docx");
  });
});

describe("resolvePanelDocumentType", () => {
  it.each([
    ["deck.pptx", "pptx", "pdf"],
    ["contract.docx", "docx", "docx"],
    ["model.xlsx", "xlsx", "spreadsheet"],
    ["filing.pdf", "pdf", "pdf"],
  ] as const)(
    "gives %s (%s) the wire type %s",
    (filename, fileType, expected) => {
      expect(resolvePanelDocumentType({ filename, fileType })).toBe(expected);
    },
  );

  it("round-trips a presentation through its title", () => {
    const type = resolvePanelDocumentType({
      filename: "deck.pptx",
      fileType: "pptx",
    });
    expect(resolveDocumentViewType({ filename: "deck.pptx", fileType: type }))
      .toBe("presentation");
  });
});

describe("fileTypeForVersion", () => {
  it.each([
    // The version's stored type decides, whatever the active document is.
    [{ file_type: "ppt", filename: "deck.ppt" }, "pptx", "ppt"],
    [{ file_type: "pptx", filename: "deck.pptx" }, "ppt", "pptx"],
    [{ file_type: "doc", filename: "Lease as signed" }, "docx", "doc"],
    [{ file_type: " DOCX ", filename: null }, "pdf", "docx"],
    [{ file_type: "pptx", filename: "deck.pptx" }, "xlsx", "pptx"],
    // Older rows without a stored type: the filename's extension.
    [{ filename: "deck.ppt" }, "pptx", "ppt"],
    [{ filename: "deck.PPTX" }, "ppt", "pptx"],
    [{ file_type: null, filename: "lease.doc" }, "docx", "doc"],
    [{ filename: "lease.docx" }, "doc", "docx"],
    [{ filename: "filing.pdf" }, "docx", "pdf"],
    [{ filename: "model.xlsx" }, "pdf", "xlsx"],
    // Neither names a known format: the document's type.
    [{ file_type: "bin", filename: "notes.final" }, "pptx", "pptx"],
    [{ filename: "pdf" }, "docx", "docx"],
    [{ filename: null }, "pptx", "pptx"],
    [{}, null, null],
  ] as const)("%j with fallback %s -> %s", (version, fallback, expected) => {
    expect(fileTypeForVersion(version, fallback)).toBe(expected);
  });

  it("keeps a legacy version out of the active document's viewer", () => {
    const viewer = (
      version: { file_type?: string | null; filename: string },
      activeType: string,
    ) =>
      resolveDocumentViewType({
        filename: version.filename,
        fileType: fileTypeForVersion(version, activeType),
      });
    expect(viewer({ file_type: "ppt", filename: "deck.ppt" }, "pptx")).toBe("pdf");
    expect(viewer({ filename: "deck.ppt" }, "pptx")).toBe("pdf");
    expect(viewer({ file_type: "pptx", filename: "deck.pptx" }, "ppt")).toBe(
      "presentation",
    );
    expect(viewer({ file_type: "doc", filename: "lease.doc" }, "docx")).toBe("pdf");
    expect(viewer({ file_type: "docx", filename: "lease.docx" }, "doc")).toBe("docx");
  });
});
