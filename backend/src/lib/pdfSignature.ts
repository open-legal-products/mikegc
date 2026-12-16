const PDF_HEADER = Buffer.from("%PDF-");
// ISO 32000 lets a reader accept the header anywhere in the first 1024 bytes
// (Annex H, implementation note 13), the window pdf.js scans and the one
// upload processing checks on a file it has on disk.
const PDF_HEADER_SEARCH_WINDOW_BYTES = 1024;

/** Whether bytes held in memory start as a PDF does. */
export function hasPdfHeader(bytes: ArrayBuffer): boolean {
  const window = Buffer.from(bytes, 0, Math.min(bytes.byteLength, PDF_HEADER_SEARCH_WINDOW_BYTES));
  return window.indexOf(PDF_HEADER) !== -1;
}
