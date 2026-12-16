import JSZip from "jszip";

/** The start of a real PDF, which is all the ingest check reads of one. */
export const pdfBytes = (): ArrayBuffer =>
  Uint8Array.from(Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n")).buffer;

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;
const RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
const DOCUMENT = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t>The term is five years.</w:t></w:r></w:p></w:body>
</w:document>`;

/** A Word package with the given main document part. */
export async function docxBytes(document: string | Uint8Array = DOCUMENT): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES);
  zip.file("_rels/.rels", RELS);
  zip.file("word/document.xml", document);
  const packed = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  return Uint8Array.from(packed).buffer;
}

/**
 * A Word package whose main document is `megabytes` of zeros: a few hundred
 * kilobytes as it arrives, far past what any parser should be handed.
 */
export const docxBomb = (megabytes: number): Promise<ArrayBuffer> =>
  docxBytes(new Uint8Array(megabytes * 1024 * 1024));
