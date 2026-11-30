/**
 * Pure client/server-compatible document parser for non-PDF academic files:
 * - `.docx` / `.odt` (Word & OpenDocument Text -> structured paragraphs, headings, tables)
 * - `.pptx` / `.odp` (PowerPoint & OpenDocument Slides -> slide-by-slide decks)
 * - `.xlsx` (Excel Spreadsheets -> multi-sheet tabular grids)
 * - `.rtf` / `.txt` (Rich Text & Plain Text -> formatted readable pages)
 * - `.doc` / `.ppt` / `.xls` (Legacy OLE2 binary fallback text extraction)
 *
 * Uses built-in Web CompressionStream (`deflate-raw`) to inflate ZIP entries in the browser
 * and Node.js without external heavy dependencies, and works 100% offline with IndexedDB blobs.
 */

export interface ParsedDocumentPage {
  page: number;
  title?: string;
  blocks: ParsedBlock[];
  plainText: string;
}

export type ParsedBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list-item"; text: string }
  | { type: "table"; rows: string[][] }
  | { type: "code"; text: string };

export interface ParsedDocument {
  kind: "word" | "presentation" | "spreadsheet" | "text";
  formatLabel: string;
  pages: ParsedDocumentPage[];
}

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedData: Uint8Array;
  uncompressedSize: number;
}

function readUint16LE(buf: Uint8Array, offset: number): number {
  return buf[offset] | (buf[offset + 1] << 8);
}

function readUint32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

/**
 * Parses a ZIP archive (DOCX, PPTX, XLSX, ODT, ODP) using the End of Central Directory (EOCD)
 * so even streamed ZIPs with data descriptors (flag bit 3) are read accurately.
 */
function parseZipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const entries = new Map<string, ZipEntry>();
  if (bytes.length < 22) return entries;

  // Locate End of Central Directory (EOCD) signature 0x06054b50 scanning backwards
  let eocdOffset = -1;
  const minSearch = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minSearch; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }

  const decoder = new TextDecoder("utf-8");

  if (eocdOffset !== -1) {
    const totalEntries = readUint16LE(bytes, eocdOffset + 10);
    const cdSize = readUint32LE(bytes, eocdOffset + 12);
    const cdOffset = readUint32LE(bytes, eocdOffset + 16);

    let ptr = cdOffset;
    const cdEnd = Math.min(bytes.length, cdOffset + cdSize);

    for (let i = 0; i < totalEntries && ptr + 46 <= cdEnd; i++) {
      if (readUint32LE(bytes, ptr) !== 0x02014b50) break;

      const compressionMethod = readUint16LE(bytes, ptr + 10);
      const compressedSize = readUint32LE(bytes, ptr + 20);
      const uncompressedSize = readUint32LE(bytes, ptr + 24);
      const fileNameLen = readUint16LE(bytes, ptr + 28);
      const extraLen = readUint16LE(bytes, ptr + 30);
      const commentLen = readUint16LE(bytes, ptr + 32);
      const localHeaderOffset = readUint32LE(bytes, ptr + 42);

      const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + fileNameLen));
      ptr += 46 + fileNameLen + extraLen + commentLen;

      if (localHeaderOffset + 30 <= bytes.length && readUint32LE(bytes, localHeaderOffset) === 0x04034b50) {
        const localNameLen = readUint16LE(bytes, localHeaderOffset + 26);
        const localExtraLen = readUint16LE(bytes, localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        const dataEnd = Math.min(bytes.length, dataStart + compressedSize);
        if (dataStart <= bytes.length) {
          entries.set(name, {
            name,
            compressionMethod,
            compressedData: bytes.subarray(dataStart, dataEnd),
            uncompressedSize,
          });
        }
      }
    }
    if (entries.size > 0) return entries;
  }

  // Fallback: sequential local file header scan if EOCD is truncated
  let offset = 0;
  while (offset + 30 <= bytes.length) {
    if (readUint32LE(bytes, offset) !== 0x04034b50) break;
    const flags = readUint16LE(bytes, offset + 6);
    const compressionMethod = readUint16LE(bytes, offset + 8);
    const compressedSize = readUint32LE(bytes, offset + 18);
    const uncompressedSize = readUint32LE(bytes, offset + 22);
    const nameLen = readUint16LE(bytes, offset + 26);
    const extraLen = readUint16LE(bytes, offset + 28);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    if ((flags & 0x08) !== 0 && compressedSize === 0) break;
    const dataEnd = Math.min(bytes.length, dataStart + compressedSize);
    entries.set(name, {
      name,
      compressionMethod,
      compressedData: bytes.subarray(dataStart, dataEnd),
      uncompressedSize,
    });
    offset = dataEnd;
  }

  return entries;
}

async function inflateZipEntry(entry: ZipEntry): Promise<string> {
  const decoder = new TextDecoder("utf-8");
  if (entry.compressionMethod === 0) {
    return decoder.decode(entry.compressedData);
  }
  if (entry.compressionMethod === 8 && typeof DecompressionStream !== "undefined") {
    try {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(entry.compressedData);
      void writer.write(copy).catch(() => {});
      void writer.close().catch(() => {});

      const reader = ds.readable.getReader();
      const chunks: Uint8Array[] = [];
      let totalLen = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          totalLen += value.byteLength;
        }
      }
      const merged = new Uint8Array(totalLen);
      let pos = 0;
      for (const c of chunks) {
        merged.set(c, pos);
        pos += c.byteLength;
      }
      return decoder.decode(merged);
    } catch {
      return "";
    }
  }
  return "";
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isNaN(code) ? "" : String.fromCodePoint(code);
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isNaN(code) ? "" : String.fromCodePoint(code);
    });
}

/**
 * Extracts text runs from a WordprocessingML paragraph (`<w:p>...</w:p>`).
 */
function extractDocxParagraphText(pXml: string): string {
  const withBreaks = pXml
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n");

  const runs: string[] = [];
  const tRegex = /<w:(?:t|delText|instrText)\b[^>]*>([\s\S]*?)<\/w:(?:t|delText|instrText)>/g;
  let match: RegExpExecArray | null;
  while ((match = tRegex.exec(withBreaks)) !== null) {
    runs.push(decodeXmlEntities(match[1]));
  }
  return runs.join("").trim();
}

/**
 * Parses a Word `.docx` document (`word/document.xml`) into structured pages.
 */
async function parseDocxZip(entries: Map<string, ZipEntry>): Promise<ParsedDocumentPage[]> {
  const docEntry = entries.get("word/document.xml");
  if (!docEntry) return [];

  const xml = await inflateZipEntry(docEntry);
  if (!xml) return [];

  const blocks: ParsedBlock[] = [];
  // Match top-level tables (`<w:tbl>...</w:tbl>`) or paragraphs (`<w:p ...>...</w:p>`)
  const tokenRegex = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g;
  let tokenMatch: RegExpExecArray | null;

  while ((tokenMatch = tokenRegex.exec(xml)) !== null) {
    const token = tokenMatch[0];
    if (token.startsWith("<w:tbl")) {
      const rows: string[][] = [];
      const trRegex = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
      let trMatch: RegExpExecArray | null;
      while ((trMatch = trRegex.exec(token)) !== null) {
        const rowCells: string[] = [];
        const tcRegex = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
        let tcMatch: RegExpExecArray | null;
        while ((tcMatch = tcRegex.exec(trMatch[1])) !== null) {
          const cellParas: string[] = [];
          const pRegex = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g;
          let pMatch: RegExpExecArray | null;
          while ((pMatch = pRegex.exec(tcMatch[1])) !== null) {
            const t = extractDocxParagraphText(pMatch[1]);
            if (t) cellParas.push(t);
          }
          rowCells.push(cellParas.join(" "));
        }
        if (rowCells.some((c) => c.length > 0)) {
          rows.push(rowCells);
        }
      }
      if (rows.length > 0) {
        blocks.push({ type: "table", rows });
      }
    } else {
      const text = extractDocxParagraphText(token);
      if (!text) continue;

      const styleMatch = token.match(/<w:pStyle\s+w:val="([^"]+)"/i);
      const styleVal = (styleMatch?.[1] || "").toLowerCase();
      const isList = /<w:numPr\b/.test(token) || styleVal.includes("list");

      if (styleVal.includes("heading1") || styleVal === "title" || styleVal === "h1") {
        blocks.push({ type: "heading", level: 1, text });
      } else if (styleVal.includes("heading2") || styleVal === "subtitle" || styleVal === "h2") {
        blocks.push({ type: "heading", level: 2, text });
      } else if (styleVal.includes("heading")) {
        blocks.push({ type: "heading", level: 3, text });
      } else if (isList) {
        blocks.push({ type: "list-item", text });
      } else {
        blocks.push({ type: "paragraph", text });
      }
    }
  }

  return paginateBlocks(blocks);
}

/**
 * Parses a PowerPoint `.pptx` presentation (`ppt/slides/slide1.xml`, ...) into slides.
 */
async function parsePptxZip(entries: Map<string, ZipEntry>): Promise<ParsedDocumentPage[]> {
  const slideEntries = Array.from(entries.values())
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.name))
    .sort((a, b) => {
      const numA = parseInt(a.name.match(/slide(\d+)\.xml/i)?.[1] || "0", 10);
      const numB = parseInt(b.name.match(/slide(\d+)\.xml/i)?.[1] || "0", 10);
      return numA - numB;
    });

  const pages: ParsedDocumentPage[] = [];
  for (let idx = 0; idx < slideEntries.length; idx++) {
    const xml = await inflateZipEntry(slideEntries[idx]);
    if (!xml) continue;

    const blocks: ParsedBlock[] = [];
    let slideTitle: string | undefined;

    // Group text by shapes (`<p:sp>...</p:sp>`) or graphicFrame tables (`<a:tbl>...</a:tbl>`)
    const shapeRegex = /<a:tbl\b[^>]*>[\s\S]*?<\/a:tbl>|<p:sp\b[^>]*>[\s\S]*?<\/p:sp>/g;
    let shapeMatch: RegExpExecArray | null;

    while ((shapeMatch = shapeRegex.exec(xml)) !== null) {
      const shapeXml = shapeMatch[0];
      if (shapeXml.startsWith("<a:tbl")) {
        const rows: string[][] = [];
        const trRegex = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g;
        let trMatch: RegExpExecArray | null;
        while ((trMatch = trRegex.exec(shapeXml)) !== null) {
          const cells: string[] = [];
          const tcRegex = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g;
          let tcMatch: RegExpExecArray | null;
          while ((tcMatch = tcRegex.exec(trMatch[1])) !== null) {
            const cellRuns: string[] = [];
            const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
            let tMatch: RegExpExecArray | null;
            while ((tMatch = tRegex.exec(tcMatch[1])) !== null) {
              cellRuns.push(decodeXmlEntities(tMatch[1]));
            }
            cells.push(cellRuns.join(" ").trim());
          }
          if (cells.some((c) => c.length > 0)) rows.push(cells);
        }
        if (rows.length > 0) blocks.push({ type: "table", rows });
        continue;
      }

      const isTitleShape = /<p:ph\b[^>]*type="(?:title|ctrTitle)"/i.test(shapeXml);
      const isSubTitleShape = /<p:ph\b[^>]*type="subTitle"/i.test(shapeXml);

      const pRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
      let pMatch: RegExpExecArray | null;
      while ((pMatch = pRegex.exec(shapeXml)) !== null) {
        const pXml = pMatch[1];
        const runs: string[] = [];
        const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRegex.exec(pXml)) !== null) {
          runs.push(decodeXmlEntities(tMatch[1]));
        }
        const line = runs.join("").trim();
        if (!line) continue;

        if (isTitleShape && !slideTitle) {
          slideTitle = line;
          blocks.push({ type: "heading", level: 1, text: line });
        } else if (isSubTitleShape) {
          blocks.push({ type: "heading", level: 2, text: line });
        } else if (/<a:buChar\b|<a:buAutoNum\b/.test(pXml) || !isTitleShape) {
          blocks.push({ type: "list-item", text: line });
        } else {
          blocks.push({ type: "paragraph", text: line });
        }
      }
    }

    // Fallback if slide uses non-standard shapes
    if (blocks.length === 0) {
      const pRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
      let pMatch: RegExpExecArray | null;
      while ((pMatch = pRegex.exec(xml)) !== null) {
        const runs: string[] = [];
        const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRegex.exec(pMatch[1])) !== null) {
          runs.push(decodeXmlEntities(tMatch[1]));
        }
        const line = runs.join("").trim();
        if (line) {
          if (!slideTitle) {
            slideTitle = line;
            blocks.push({ type: "heading", level: 1, text: line });
          } else {
            blocks.push({ type: "list-item", text: line });
          }
        }
      }
    }

    const plainText = blocks
      .map((b) => (b.type === "table" ? b.rows.map((r) => r.join(" | ")).join("\n") : b.text))
      .join("\n");

    pages.push({
      page: idx + 1,
      title: slideTitle || `Slide ${idx + 1}`,
      blocks:
        blocks.length > 0
          ? blocks
          : [{ type: "paragraph", text: "(Visual slide with no embedded text runs)" }],
      plainText,
    });
  }

  return pages;
}

/**
 * Parses an Excel `.xlsx` workbook (`xl/sharedStrings.xml`, `xl/workbook.xml`, `xl/worksheets/sheet*.xml`).
 */
async function parseXlsxZip(entries: Map<string, ZipEntry>): Promise<ParsedDocumentPage[]> {
  const sharedStrings: string[] = [];
  const ssEntry = entries.get("xl/sharedStrings.xml");
  if (ssEntry) {
    const ssXml = await inflateZipEntry(ssEntry);
    const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let siMatch: RegExpExecArray | null;
    while ((siMatch = siRegex.exec(ssXml)) !== null) {
      const parts: string[] = [];
      const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
      let tMatch: RegExpExecArray | null;
      while ((tMatch = tRegex.exec(siMatch[1])) !== null) {
        parts.push(decodeXmlEntities(tMatch[1]));
      }
      sharedStrings.push(parts.join(""));
    }
  }

  const sheetNames: string[] = [];
  const wbEntry = entries.get("xl/workbook.xml");
  if (wbEntry) {
    const wbXml = await inflateZipEntry(wbEntry);
    const sheetRegex = /<sheet\b[^>]*name="([^"]+)"/g;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = sheetRegex.exec(wbXml)) !== null) {
      sheetNames.push(decodeXmlEntities(sMatch[1]));
    }
  }

  const sheetEntries = Array.from(entries.values())
    .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.name))
    .sort((a, b) => {
      const numA = parseInt(a.name.match(/sheet(\d+)\.xml/i)?.[1] || "0", 10);
      const numB = parseInt(b.name.match(/sheet(\d+)\.xml/i)?.[1] || "0", 10);
      return numA - numB;
    });

  const pages: ParsedDocumentPage[] = [];
  for (let idx = 0; idx < sheetEntries.length; idx++) {
    const xml = await inflateZipEntry(sheetEntries[idx]);
    if (!xml) continue;

    const rows: string[][] = [];
    const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rMatch: RegExpExecArray | null;
    while ((rMatch = rowRegex.exec(xml)) !== null && rows.length < 300) {
      const rowXml = rMatch[1];
      const cells: string[] = [];
      const cRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
      let cMatch: RegExpExecArray | null;
      while ((cMatch = cRegex.exec(rowXml)) !== null) {
        const attrs = cMatch[1];
        const inner = cMatch[2];
        const typeMatch = attrs.match(/\bt="([^"]+)"/);
        const cellType = typeMatch?.[1] || "";

        let val = "";
        if (cellType === "inlineStr") {
          const tMatch = inner.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/);
          val = tMatch ? decodeXmlEntities(tMatch[1]) : "";
        } else {
          const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
          const rawV = vMatch ? decodeXmlEntities(vMatch[1]) : "";
          if (cellType === "s") {
            const sIdx = parseInt(rawV, 10);
            val = !Number.isNaN(sIdx) && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : rawV;
          } else {
            val = rawV;
          }
        }
        cells.push(val);
      }
      if (cells.some((c) => c.trim().length > 0)) {
        rows.push(cells);
      }
    }

    const sheetTitle = sheetNames[idx] || `Sheet ${idx + 1}`;
    const blocks: ParsedBlock[] =
      rows.length > 0
        ? [{ type: "table", rows }]
        : [{ type: "paragraph", text: "(Empty worksheet)" }];

    pages.push({
      page: idx + 1,
      title: sheetTitle,
      blocks,
      plainText: rows.map((r) => r.join(" | ")).join("\n"),
    });
  }

  return pages;
}

/**
 * Parses OpenDocument Text (`.odt`) or Presentation (`.odp`) (`content.xml`).
 */
async function parseOdfZip(
  entries: Map<string, ZipEntry>,
  isPresentation: boolean
): Promise<ParsedDocumentPage[]> {
  const contentEntry = entries.get("content.xml");
  if (!contentEntry) return [];
  const xml = await inflateZipEntry(contentEntry);
  if (!xml) return [];

  const stripTags = (s: string) =>
    decodeXmlEntities(s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

  if (isPresentation) {
    const pages: ParsedDocumentPage[] = [];
    const pageRegex = /<draw:page\b[^>]*>([\s\S]*?)<\/draw:page>/g;
    let pMatch: RegExpExecArray | null;
    let idx = 0;
    while ((pMatch = pageRegex.exec(xml)) !== null) {
      idx++;
      const blocks: ParsedBlock[] = [];
      let title: string | undefined;
      const paraRegex = /<text:(?:h|p)\b[^>]*>([\s\S]*?)<\/text:(?:h|p)>/g;
      let tMatch: RegExpExecArray | null;
      while ((tMatch = paraRegex.exec(pMatch[1])) !== null) {
        const text = stripTags(tMatch[1]);
        if (!text) continue;
        if (!title) {
          title = text;
          blocks.push({ type: "heading", level: 1, text });
        } else {
          blocks.push({ type: "list-item", text });
        }
      }
      pages.push({
        page: idx,
        title: title || `Slide ${idx}`,
        blocks: blocks.length > 0 ? blocks : [{ type: "paragraph", text: "(Visual slide)" }],
        plainText: blocks.map((b) => (b.type === "table" ? "" : b.text)).join("\n"),
      });
    }
    if (pages.length > 0) return pages;
  }

  const blocks: ParsedBlock[] = [];
  const paraRegex = /<text:(h|p)\b[^>]*>([\s\S]*?)<\/text:\1>/g;
  let match: RegExpExecArray | null;
  while ((match = paraRegex.exec(xml)) !== null) {
    const tag = match[1];
    const text = stripTags(match[2]);
    if (!text) continue;
    if (tag === "h") {
      blocks.push({ type: "heading", level: 2, text });
    } else {
      blocks.push({ type: "paragraph", text });
    }
  }
  return paginateBlocks(blocks);
}

/**
 * Strips RTF control words and extracts clean paragraphs.
 */
function parseRtfBytes(bytes: Uint8Array): ParsedDocumentPage[] {
  const raw = new TextDecoder("latin1").decode(bytes);
  const cleaned = raw
    .replace(/\\par\b/g, "\n")
    .replace(/\\line\b/g, "\n")
    .replace(/\\tab\b/g, "\t")
    .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\{\\\*\\[^{}]+\}/g, "")
    .replace(/\\(?:fonttbl|colortbl|stylesheet|info)[^{}]*(?:\{[^{}]*\}[^{}]*)*/g, "")
    .replace(/\\[a-zA-Z]+-?\d*\s?/g, "")
    .replace(/[{}]/g, "");

  return parsePlainTextToPages(cleaned);
}

/**
 * Extracts readable ASCII/UTF-16 text runs from legacy binary Office files (`.doc`, `.ppt`, `.xls`).
 */
function parseLegacyBinaryBytes(bytes: Uint8Array): ParsedDocumentPage[] {
  const chunks: string[] = [];

  // 1. Scan for UTF-16LE printable sequences (common in Word/PowerPoint Unicode streams)
  let currentUtf16: number[] = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const lo = bytes[i];
    const hi = bytes[i + 1];
    if (hi === 0 && ((lo >= 32 && lo <= 126) || lo === 10 || lo === 13 || lo === 9)) {
      currentUtf16.push(lo);
    } else {
      if (currentUtf16.length >= 24) {
        const s = String.fromCharCode(...currentUtf16).trim();
        if (s && /[a-zA-Z]{3,}/.test(s)) chunks.push(s);
      }
      currentUtf16 = [];
    }
  }

  // 2. Scan for ASCII printable sequences
  let currentAscii: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if ((b >= 32 && b <= 126) || b === 10 || b === 13 || b === 9) {
      currentAscii.push(b);
    } else {
      if (currentAscii.length >= 28) {
        const s = String.fromCharCode(...currentAscii).trim();
        if (
          s &&
          /[a-zA-Z]{4,}/.test(s) &&
          !/^(?:Root Entry|Microsoft|Word\.Document|PowerPoint|SummaryInformation|DocumentSummary|Normal\.dot)/i.test(s)
        ) {
          chunks.push(s);
        }
      }
      currentAscii = [];
    }
  }

  const combined = chunks.join("\n\n");
  if (!combined.trim()) {
    return [
      {
        page: 1,
        title: "Document Preview",
        blocks: [
          {
            type: "paragraph",
            text: "This legacy binary document contains embedded objects or non-text streams. Use Download to view full formatting in your desktop application.",
          },
        ],
        plainText: "",
      },
    ];
  }
  return parsePlainTextToPages(combined);
}

function parsePlainTextToPages(rawText: string): ParsedDocumentPage[] {
  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  const blocks: ParsedBlock[] = [];
  let currentPara: string[] = [];

  const flushPara = () => {
    if (currentPara.length > 0) {
      const joined = currentPara.join("\n").trim();
      if (joined) blocks.push({ type: "paragraph", text: joined });
      currentPara = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushPara();
      continue;
    }
    if (/^#{1,3}\s+/.test(trimmed)) {
      flushPara();
      const level = Math.min(3, trimmed.match(/^#+/)?.[0].length || 1) as 1 | 2 | 3;
      blocks.push({ type: "heading", level, text: trimmed.replace(/^#{1,3}\s+/, "") });
    } else if (/^[-*•]\s+/.test(trimmed)) {
      flushPara();
      blocks.push({ type: "list-item", text: trimmed.replace(/^[-*•]\s+/, "") });
    } else {
      currentPara.push(line);
    }
  }
  flushPara();

  return paginateBlocks(blocks);
}

/**
 * Splits a stream of document blocks into readable pages (~2,400 characters or ~18 blocks per page)
 * so pagination, search, reading progress, and AI Study Companion citations work identically to PDFs.
 */
function paginateBlocks(blocks: ParsedBlock[]): ParsedDocumentPage[] {
  if (blocks.length === 0) {
    return [
      {
        page: 1,
        title: "Page 1",
        blocks: [{ type: "paragraph", text: "(No readable text content found in document)" }],
        plainText: "",
      },
    ];
  }

  const pages: ParsedDocumentPage[] = [];
  let currentBlocks: ParsedBlock[] = [];
  let currentChars = 0;

  const flushPage = () => {
    if (currentBlocks.length === 0) return;
    const pageNum = pages.length + 1;
    const firstHeading = currentBlocks.find((b) => b.type === "heading");
    const plainText = currentBlocks
      .map((b) => (b.type === "table" ? b.rows.map((r) => r.join(" | ")).join("\n") : b.text))
      .join("\n");
    pages.push({
      page: pageNum,
      title: firstHeading && firstHeading.type === "heading" ? firstHeading.text : `Page ${pageNum}`,
      blocks: currentBlocks,
      plainText,
    });
    currentBlocks = [];
    currentChars = 0;
  };

  for (const block of blocks) {
    const blockLen =
      block.type === "table"
        ? block.rows.reduce((sum, r) => sum + r.join(" ").length, 0)
        : block.text.length;

    if (
      currentBlocks.length > 0 &&
      (currentChars + blockLen > 2400 ||
        currentBlocks.length >= 20 ||
        (block.type === "heading" && block.level === 1 && currentChars > 600))
    ) {
      flushPage();
    }

    currentBlocks.push(block);
    currentChars += blockLen;
  }
  flushPage();

  return pages;
}

/**
 * Main entry point: parses raw file bytes for any supported non-PDF academic document format.
 */
export async function parseDocumentBytes(
  bytes: Uint8Array,
  fileName?: string
): Promise<ParsedDocument> {
  const ext = (fileName || "").toLowerCase().split(".").pop() || "";
  const isZip =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;

  if (isZip) {
    const entries = parseZipEntries(bytes);

    if (ext === "pptx" || entries.has("ppt/presentation.xml")) {
      const pages = await parsePptxZip(entries);
      return {
        kind: "presentation",
        formatLabel: "PowerPoint Presentation",
        pages: pages.length > 0 ? pages : paginateBlocks([]),
      };
    }

    if (ext === "xlsx" || entries.has("xl/workbook.xml")) {
      const pages = await parseXlsxZip(entries);
      return {
        kind: "spreadsheet",
        formatLabel: "Excel Spreadsheet",
        pages: pages.length > 0 ? pages : paginateBlocks([]),
      };
    }

    if (ext === "odp") {
      const pages = await parseOdfZip(entries, true);
      return {
        kind: "presentation",
        formatLabel: "OpenDocument Presentation",
        pages: pages.length > 0 ? pages : paginateBlocks([]),
      };
    }

    if (ext === "odt" || entries.has("content.xml")) {
      const pages = await parseOdfZip(entries, false);
      return {
        kind: "word",
        formatLabel: "OpenDocument Text",
        pages: pages.length > 0 ? pages : paginateBlocks([]),
      };
    }

    // Default ZIP -> DOCX
    const pages = await parseDocxZip(entries);
    return {
      kind: "word",
      formatLabel: "Word Document",
      pages: pages.length > 0 ? pages : paginateBlocks([]),
    };
  }

  if (ext === "rtf" || (bytes.length >= 5 && new TextDecoder("ascii").decode(bytes.subarray(0, 5)) === "{\\rtf")) {
    return {
      kind: "word",
      formatLabel: "Rich Text Document",
      pages: parseRtfBytes(bytes),
    };
  }

  if (ext === "txt") {
    const text = new TextDecoder("utf-8").decode(bytes);
    return {
      kind: "text",
      formatLabel: "Text Document",
      pages: parsePlainTextToPages(text),
    };
  }

  if (["doc", "ppt", "xls"].includes(ext)) {
    const kind = ext === "ppt" ? "presentation" : ext === "xls" ? "spreadsheet" : "word";
    const label =
      ext === "ppt"
        ? "PowerPoint Slides"
        : ext === "xls"
          ? "Excel Spreadsheet"
          : "Word Document";
    return {
      kind,
      formatLabel: label,
      pages: parseLegacyBinaryBytes(bytes),
    };
  }

  // Generic UTF-8 text fallback
  const fallbackText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return {
    kind: "text",
    formatLabel: "Document",
    pages: parsePlainTextToPages(fallbackText),
  };
}
