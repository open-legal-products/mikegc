import { useEffect, useRef } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticatedFetch } from "@/app/lib/authEvents";
import type { DocumentVersion } from "@/app/lib/mikeApi";
import type { DocxRendererProps } from "./views/DocxRenderer.types";
import type { PptxRendererProps } from "./views/EigenpalPptxRenderer";
import type { Document } from "./types";
import { DocumentSidePanel } from "./DocumentSidePanel";
import { PptxView } from "./views/PptxView";

// The panel's real DOCX and PPTX views run here, with their shared byte
// cache; only the EigenPal renderers and the network are stood in for.
vi.mock("@/app/lib/authEvents", async (original) => ({
    ...(await original<typeof import("@/app/lib/authEvents")>()),
    authenticatedFetch: vi.fn(),
}));
vi.mock("./views/EigenpalPptxRenderer", () => ({
    default: (props: PptxRendererProps) => <MockPptxRenderer {...props} />,
}));
vi.mock("./views/EigenpalDocxRenderer", () => ({
    default: (props: DocxRendererProps) => <MockDocxRenderer {...props} />,
}));
vi.mock("./views/PdfView", () => ({
    PdfView: ({ doc }: { doc: { version_id?: string | null } }) => (
        <div data-testid="pdf-view">PDF rendition of {doc.version_id}</div>
    ),
}));
vi.mock("./views/SpreadsheetView", () => ({
    SpreadsheetView: ({ versionId }: { versionId?: string | null }) => (
        <div data-testid="spreadsheet-view">Workbook {versionId}</div>
    ),
}));

/** Each renderer shows the first byte of the file it was handed. */
function MockPptxRenderer({ bytes, onReady }: PptxRendererProps) {
    useEffect(() => onReady(), [onReady]);
    return <div data-testid="pptx-renderer">Deck {new Uint8Array(bytes)[0]}</div>;
}

function MockDocxRenderer({ bytes, onReady }: DocxRendererProps) {
    const scroll = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!scroll.current || !content.current) return;
        onReady({
            scroll: scroll.current,
            content: content.current,
            exportDocx: async () => bytes,
            selectText: () => false,
            clearTextSelection: () => {},
            activateRevision: () => false,
            clearRevisionHighlight: () => {},
        });
    }, [bytes, onReady]);
    return (
        <div ref={scroll} data-testid="docx-renderer">
            <div ref={content}>Draft {new Uint8Array(bytes)[0]}</div>
        </div>
    );
}

/** What the backend's /file route would send: the stored file's first byte. */
function storeFile(firstByte: number) {
    vi.mocked(authenticatedFetch).mockImplementation(
        async () => new Response(new Uint8Array([firstByte])),
    );
}

let nextId = 0;
// The byte cache is module-wide, so each test reads its own document.
function document(filename: string, fileType: string): Document {
    return {
        id: `doc-${++nextId}`,
        project_id: null,
        filename,
        file_type: fileType,
        storage_path: null,
        pdf_storage_path: null,
        size_bytes: 10,
        page_count: null,
        structure_tree: null,
        status: "ready",
        created_at: "2026-09-01T00:00:00.000Z",
        active_version_number: 1,
    } as Document;
}

function version(overrides: Partial<DocumentVersion>): DocumentVersion {
    return {
        id: "v1",
        version_number: 1,
        source: "upload",
        created_at: "2026-09-01T00:00:00.000Z",
        filename: null,
        size_bytes: 10,
        ...overrides,
    };
}

function panel(
    doc: Document,
    versions: DocumentVersion[],
    versionId: string | null = null,
    onReplaceVersion: () => Promise<void> | void = vi.fn(),
) {
    const noop = vi.fn();
    return (
        <DocumentSidePanel
            doc={doc}
            versionId={versionId}
            currentVersionId={versions[versions.length - 1]?.id ?? null}
            versions={versions}
            versionsLoading={false}
            onClose={noop}
            onLoadVersions={noop}
            onSelectVersion={noop}
            onDownloadDocument={noop}
            onDownloadVersion={noop}
            onRenameVersion={noop}
            onDeleteVersion={noop}
            onUploadNewVersion={noop}
            onReplaceVersion={onReplaceVersion}
            onDelete={noop}
        />
    );
}

beforeEach(() => vi.mocked(authenticatedFetch).mockReset());
afterEach(cleanup);

describe("a version whose file was replaced in place", () => {
    // Replacing a version keeps its id and rewrites its file, its upload time
    // and its size (processReplacementDocumentVersion in the backend).
    const replaced = {
        created_at: "2026-09-02T09:30:00.000Z",
        size_bytes: 20,
    };

    it("shows the new presentation, not the deck cached under the same version id", async () => {
        const doc = document("deck.pptx", "pptx");
        const original = version({ filename: "deck.pptx", file_type: "pptx" });
        storeFile(1);
        const view = render(panel(doc, [original]));
        expect(await screen.findByTestId("pptx-renderer")).toHaveTextContent("Deck 1");

        storeFile(2);
        view.rerender(panel(doc, [{ ...original, ...replaced }]));

        await waitFor(() =>
            expect(screen.getByTestId("pptx-renderer")).toHaveTextContent("Deck 2"),
        );
        expect(authenticatedFetch).toHaveBeenCalledTimes(2);
    });

    it("shows the new Word document, not the one cached under the same version id", async () => {
        const doc = document("draft.docx", "docx");
        const original = version({ filename: "draft.docx", file_type: "docx" });
        storeFile(1);
        const view = render(panel(doc, [original]));
        expect(await screen.findByTestId("docx-renderer")).toHaveTextContent("Draft 1");

        storeFile(2);
        view.rerender(panel(doc, [{ ...original, ...replaced }]));

        await waitFor(() =>
            expect(screen.getByTestId("docx-renderer")).toHaveTextContent("Draft 2"),
        );
        expect(authenticatedFetch).toHaveBeenCalledTimes(2);
    });

    it("drops the replaced version's bytes for viewers that key the cache differently", async () => {
        // The assistant and project panels read the same cache without the
        // version's upload time in their key.
        const doc = document("deck.pptx", "pptx");
        const original = version({ filename: "deck.pptx", file_type: "pptx" });
        storeFile(1);
        const elsewhere = render(<PptxView documentId={doc.id} versionId="v1" />);
        expect(await screen.findByTestId("pptx-renderer")).toHaveTextContent("Deck 1");
        elsewhere.unmount();

        const onReplaceVersion = vi.fn(async () => storeFile(2));
        const view = render(panel(doc, [original], null, onReplaceVersion));
        fireEvent.click(screen.getByRole("button", { name: "Replace Version 1" }));
        const picker = await waitFor(() => {
            const input = window.document.querySelector<HTMLInputElement>(
                'input[type="file"][accept=".docx,.doc"]',
            );
            expect(input).not.toBeNull();
            return input!;
        });
        // The picker opens on a timer after the version is chosen.
        await new Promise((resolve) => setTimeout(resolve, 0));
        fireEvent.change(picker, {
            target: { files: [new File(["new"], "deck.pptx")] },
        });
        fireEvent.click(await screen.findByRole("button", { name: "Replace" }));
        await waitFor(() => expect(onReplaceVersion).toHaveBeenCalledOnce());
        await waitFor(() =>
            expect(screen.queryByRole("button", { name: "Replace" })).not.toBeInTheDocument(),
        );
        view.unmount();

        render(<PptxView documentId={doc.id} versionId="v1" />);
        expect(await screen.findByTestId("pptx-renderer")).toHaveTextContent("Deck 2");
    });

    it("keeps using the cached bytes while the version is unchanged", async () => {
        const doc = document("deck.pptx", "pptx");
        const original = version({ filename: "deck.pptx", file_type: "pptx" });
        storeFile(1);
        const view = render(panel(doc, [original]));
        expect(await screen.findByTestId("pptx-renderer")).toHaveTextContent("Deck 1");

        // A rename changes the label only: the same bytes, no second read.
        view.rerender(panel(doc, [{ ...original, filename: "board deck.pptx" }]));
        view.unmount();
        render(panel(doc, [{ ...original, filename: "board deck.pptx" }]));

        expect(await screen.findByTestId("pptx-renderer")).toHaveTextContent("Deck 1");
        expect(authenticatedFetch).toHaveBeenCalledTimes(1);
    });
});

describe("a history that mixes file formats", () => {
    const shown = () =>
        ["pptx-renderer", "docx-renderer", "pdf-view", "spreadsheet-view"].filter(
            (id) => screen.queryByTestId(id),
        );

    async function open(
        doc: Document,
        versions: DocumentVersion[],
        versionId: string,
    ) {
        storeFile(1);
        render(panel(doc, versions, versionId));
        await waitFor(() => expect(shown()).toHaveLength(1));
        return shown()[0];
    }

    const ppt = version({ id: "old", version_number: 1, filename: "deck.ppt", file_type: "ppt" });
    const pptx = version({ id: "new", version_number: 2, filename: "deck.pptx", file_type: "pptx" });
    const legacyDoc = version({ id: "old", version_number: 1, filename: "lease.doc", file_type: "doc" });
    const docx = version({ id: "new", version_number: 2, filename: "lease.docx", file_type: "docx" });

    it("opens a legacy .ppt version of a .pptx document as its PDF rendition", async () => {
        const doc = document("deck.pptx", "pptx");
        expect(await open(doc, [ppt, pptx], "old")).toBe("pdf-view");
        expect(screen.getByTestId("pdf-view")).toHaveTextContent("PDF rendition of old");
    });

    it("opens the .pptx version of that document in the presentation viewer", async () => {
        const doc = document("deck.pptx", "pptx");
        expect(await open(doc, [ppt, pptx], "new")).toBe("pptx-renderer");
    });

    it("opens a .pptx version of a legacy .ppt document in the presentation viewer", async () => {
        const doc = document("deck.ppt", "ppt");
        const versions = [
            { ...pptx, id: "old", version_number: 1 },
            { ...ppt, id: "new", version_number: 2 },
        ];
        expect(await open(doc, versions, "old")).toBe("pptx-renderer");
        cleanup();
        expect(await open(doc, versions, "new")).toBe("pdf-view");
    });

    it("opens .doc and .docx versions of one document in their own viewers", async () => {
        const doc = document("lease.docx", "docx");
        expect(await open(doc, [legacyDoc, docx], "old")).toBe("pdf-view");
        cleanup();
        expect(await open(doc, [legacyDoc, docx], "new")).toBe("docx-renderer");
    });

    it("trusts a version's stored type when its name carries no extension", async () => {
        // A renamed version: only the stored type says what the bytes are.
        const doc = document("lease.docx", "docx");
        const renamed = { ...legacyDoc, filename: "Lease as signed" };
        expect(await open(doc, [renamed, docx], "old")).toBe("pdf-view");
        cleanup();
        const deck = document("deck.pptx", "pptx");
        const renamedDeck = { ...ppt, filename: "Board deck 2019" };
        expect(await open(deck, [renamedDeck, pptx], "old")).toBe("pdf-view");
    });

    it("does not open a presentation version of a workbook as a spreadsheet", async () => {
        const doc = document("model.xlsx", "xlsx");
        const versions = [
            pptx,
            version({ id: "sheet", version_number: 3, filename: "model.xlsx", file_type: "xlsx" }),
        ];
        expect(await open(doc, versions, "new")).toBe("pptx-renderer");
        cleanup();
        expect(await open(doc, versions, "sheet")).toBe("spreadsheet-view");
    });

    it("falls back to the document's type for a version that records neither", async () => {
        const doc = document("deck.pptx", "pptx");
        const bare = version({ id: "bare", filename: null });
        expect(await open(doc, [bare], "bare")).toBe("pptx-renderer");
    });
});
