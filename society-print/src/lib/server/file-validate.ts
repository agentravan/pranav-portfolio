import "server-only";
import zlib from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { MIME, type AllowedMime } from "@/lib/supabase";

export type Inspection = { ok: true; pages: number | null } | { ok: false; reason: string };

const fail = (reason: string): Inspection => ({ ok: false, reason });

// ----------------------------------------------------------------- magic bytes
const isPng = (b: Buffer) => b.length > 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
const isJpeg = (b: Buffer) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isZip = (b: Buffer) => b.length > 30 && b.readUInt32LE(0) === 0x04034b50;
const isPdf = (b: Buffer) => b.length > 64 && b.subarray(0, 1024).toString("latin1").includes("%PDF-");

/** Detect HTML/SVG/script polyglots hidden inside an image/PDF header region. */
function hasMarkupPolyglot(b: Buffer) {
  const head = b.subarray(0, 4096).toString("latin1").toLowerCase();
  return /<(script|html|svg|iframe|object|embed)[\s>]/.test(head);
}

// ----------------------------------------------------------------- PDF
async function inspectPdf(b: Buffer): Promise<Inspection> {
  if (!isPdf(b)) return fail("File is not a real PDF.");
  if (hasMarkupPolyglot(b)) return fail("PDF contains embedded markup and was rejected.");
  if (!b.subarray(Math.max(0, b.length - 4096)).toString("latin1").includes("%%EOF")) return fail("PDF looks truncated or damaged.");
  const text = b.toString("latin1");
  // Active content is never needed for printing: JS, launch actions, embedded files, rich media.
  if (/\/(JavaScript|JS|Launch|EmbeddedFile|RichMedia|AA)\b/.test(text) || /\/J#[0-9a-f]{2}/i.test(text))
    return fail("PDF contains active content (scripts/attachments). Please export a plain PDF.");
  try {
    const doc = await PDFDocument.load(b, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
    const n = doc.getPageCount();
    if (n < 1 || n > 2000) return fail("PDF must have 1–2000 pages.");
    return { ok: true, pages: n };
  } catch {
    return fail("PDF is damaged or unreadable. Please re-export it.");
  }
}

// ----------------------------------------------------------------- images
function inspectPng(b: Buffer): Inspection {
  if (!isPng(b)) return fail("File is not a real PNG image.");
  if (hasMarkupPolyglot(b)) return fail("Image contains embedded markup and was rejected.");
  const w = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  if (!w || !h || w > 12000 || h > 12000 || w * h > 100_000_000) return fail("Image dimensions are too large.");
  return { ok: true, pages: 1 };
}

function inspectJpeg(b: Buffer): Inspection {
  if (!isJpeg(b)) return fail("File is not a real JPG image.");
  if (hasMarkupPolyglot(b)) return fail("Image contains embedded markup and was rejected.");
  // Walk markers to SOFn for dimensions (decompression-bomb guard)
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if (len < 2) break;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const h = b.readUInt16BE(i + 5);
      const w = b.readUInt16BE(i + 7);
      if (!w || !h || w * h > 100_000_000) return fail("Image dimensions are too large.");
      return { ok: true, pages: 1 };
    }
    i += 2 + len;
  }
  return fail("JPG image is damaged.");
}

// ----------------------------------------------------------------- DOCX (zip, parsed without extraction)
type ZipEntry = { name: string; method: number; compSize: number; uncSize: number; localOff: number };

function readZip(b: Buffer): ZipEntry[] {
  const min = Math.max(0, b.length - 65557);
  let eocd = -1;
  for (let i = b.length - 22; i >= min; i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("no eocd");
  const count = b.readUInt16LE(eocd + 10);
  const cdSize = b.readUInt32LE(eocd + 12);
  const cdOff = b.readUInt32LE(eocd + 16);
  if (count === 0 || count > 5000 || cdOff + cdSize > b.length) throw new Error("bad cd");
  const out: ZipEntry[] = [];
  let p = cdOff;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw new Error("bad entry");
    const nameLen = b.readUInt16LE(p + 28), extraLen = b.readUInt16LE(p + 30), commLen = b.readUInt16LE(p + 32);
    out.push({
      method: b.readUInt16LE(p + 10),
      compSize: b.readUInt32LE(p + 20),
      uncSize: b.readUInt32LE(p + 24),
      localOff: b.readUInt32LE(p + 42),
      name: b.toString("utf8", p + 46, p + 46 + nameLen),
    });
    p += 46 + nameLen + extraLen + commLen;
  }
  return out;
}

function readEntry(b: Buffer, e: ZipEntry, maxOut: number): string {
  const lh = e.localOff;
  if (lh + 30 > b.length || b.readUInt32LE(lh) !== 0x04034b50) throw new Error("bad local header");
  const start = lh + 30 + b.readUInt16LE(lh + 26) + b.readUInt16LE(lh + 28);
  const data = b.subarray(start, start + e.compSize);
  if (e.method === 0) return data.subarray(0, maxOut).toString("utf8");
  if (e.method === 8) return zlib.inflateRawSync(data, { maxOutputLength: maxOut }).toString("utf8"); // bomb-safe
  throw new Error("unsupported compression");
}

function inspectDocx(b: Buffer): Inspection {
  if (!isZip(b)) return fail("File is not a real DOCX document.");
  let entries: ZipEntry[];
  try {
    entries = readZip(b);
  } catch {
    return fail("DOCX is damaged.");
  }
  const names = new Set(entries.map((e) => e.name));
  if (!names.has("[Content_Types].xml") || !names.has("word/document.xml")) return fail("File is not a valid Word document.");
  if (entries.some((e) => /(^|\/)\.\.(\/|$)|^\/|\\/.test(e.name))) return fail("DOCX contains unsafe paths.");
  if (entries.some((e) => /vbaProject\.bin$|activeX|\.(exe|dll|js|vbs|hta|ps1|bat|cmd|scr)$/i.test(e.name)))
    return fail("DOCX contains macros or executable content.");
  const totalUnc = entries.reduce((s, e) => s + e.uncSize, 0);
  if (totalUnc > 300 * 1024 * 1024) return fail("DOCX expands too large (possible zip bomb).");

  try {
    const ct = entries.find((e) => e.name === "[Content_Types].xml")!;
    if (/macroEnabled/i.test(readEntry(b, ct, 256 * 1024))) return fail("Macro-enabled documents are not accepted.");
    // Remote template injection (attachedTemplate with external target)
    const settingsRels = entries.find((e) => e.name === "word/_rels/settings.xml.rels");
    if (settingsRels && /TargetMode\s*=\s*"External"/i.test(readEntry(b, settingsRels, 256 * 1024)))
      return fail("DOCX references an external template and was rejected.");
    const app = entries.find((e) => e.name === "docProps/app.xml");
    const m = app ? /<Pages>(\d{1,4})<\/Pages>/.exec(readEntry(b, app, 256 * 1024)) : null;
    const pages = m ? Number(m[1]) : null;
    return { ok: true, pages: pages && pages >= 1 && pages <= 2000 ? pages : null };
  } catch {
    return fail("DOCX is damaged or too large to inspect.");
  }
}

/** Content-based validation: never trusts extension or client Content-Type. */
export async function inspectFile(buf: Buffer, declared: AllowedMime): Promise<Inspection> {
  switch (declared) {
    case MIME.pdf: return inspectPdf(buf);
    case MIME.png: return inspectPng(buf);
    case MIME.jpg: return inspectJpeg(buf);
    case MIME.docx: return inspectDocx(buf);
    default: return fail("Unsupported file type.");
  }
}

/** Display-only filename: no paths, control or bidi-override chars; extension forced to real type. */
export function safeFileName(name: string, ext: string) {
  let base = name
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, "")
    .replace(/[\\/:*?"<>|`$]/g, "_")
    .replace(/\.[A-Za-z0-9]{1,6}$/, "")
    .replace(/^[.\s_-]+|[.\s]+$/g, "")
    .slice(0, 80);
  if (!base) base = "document";
  return `${base}.${ext}`;
}
