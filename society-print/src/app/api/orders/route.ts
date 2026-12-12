import { NextResponse } from "next/server";
import { PDFDocument } from "pdf-lib";
import { ALLOWED_TYPES, BUCKET, MAX_FILE_BYTES, getServiceClient } from "@/lib/supabase";
import { generatePin, hashPin } from "@/lib/server-utils";
import { notifyAdmin } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const PATH_RE = /^uploads\/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|docx)$/;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const clean = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/[\u0000-\u001F\u007F<>]/g, "")
    .trim()
    .slice(0, max);

export async function POST(req: Request) {
  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return bad("Invalid request");
  }

  if (b.website) return bad("Rejected"); // honeypot
  if (b.consent !== true) return bad("DPDP consent is required");

  const customer_name = clean(b.name, 60);
  const flat_no = clean(b.flatNo, 20).toUpperCase();
  const phone = String(b.phone ?? "").replace(/\D/g, "").slice(-10);
  const file_path = String(b.filePath ?? "");
  const file_name = clean(b.fileName, 200) || "document";
  const file_mime = String(b.fileMime ?? "");
  const color_mode = b.colorMode === "color" ? "color" : "bw";
  const sides = b.sides === "double" ? "double" : "single";
  const copies = Math.trunc(Number(b.copies));
  let pages = Math.trunc(Number(b.pages));
  const binding = b.binding === true;
  const notes = clean(b.notes, 300) || null;
  const payment_method = b.paymentMethod === "online" ? "online" : "pickup";
  const payment_ref = payment_method === "online" ? String(b.paymentRef ?? "").replace(/\s/g, "") : null;

  if (customer_name.length < 2) return bad("Enter your name");
  if (!flat_no) return bad("Enter flat number");
  if (!/^[6-9]\d{9}$/.test(phone)) return bad("Enter a valid 10-digit Indian mobile number");
  if (!PATH_RE.test(file_path)) return bad("Invalid file reference");
  if (!ALLOWED_TYPES[file_mime]) return bad("Unsupported file type");
  if (!Number.isFinite(copies) || copies < 1 || copies > 100) return bad("Copies must be 1–100");
  if (!Number.isFinite(pages) || pages < 1 || pages > 2000) return bad("Pages must be 1–2000");
  if (payment_method === "online" && !/^[A-Za-z0-9]{6,30}$/.test(payment_ref || ""))
    return bad("Enter a valid UPI UTR / reference number");

  const sb = getServiceClient();

  // Verify uploaded object exists in private bucket & re-derive page count server-side
  const { data: blob, error: dlErr } = await sb.storage.from(BUCKET).download(file_path);
  if (dlErr || !blob) return bad("Uploaded file not found. Please re-upload.");
  if (blob.size > MAX_FILE_BYTES) return bad("File exceeds 25MB");
  const file_size = blob.size;

  if (file_mime === "application/pdf") {
    try {
      const pdf = await PDFDocument.load(await blob.arrayBuffer(), { ignoreEncryption: true, updateMetadata: false });
      pages = pdf.getPageCount();
    } catch {
      /* keep client-declared pages for unparsable PDFs; admin verifies */
    }
  } else if (file_mime.startsWith("image/")) {
    pages = 1;
  }

  const id = crypto.randomUUID();
  const pin = generatePin();

  const { data: order, error } = await sb
    .from("orders")
    .insert({
      id,
      customer_name,
      flat_no,
      phone,
      file_path,
      file_name,
      file_mime,
      file_size,
      pages,
      color_mode,
      sides,
      copies,
      binding,
      notes,
      payment_method,
      payment_ref,
      pin_hash: hashPin(id, pin),
      consent_given: true,
    })
    .select("id, flat_no, pages, copies, color_mode, sides, binding, amount, payment_method, payment_ref, expires_at")
    .single();

  if (error || !order) {
    if (error?.code === "23505") return bad("This file is already attached to an order");
    return bad("Could not place order. Please try again.", 500);
  }

  await notifyAdmin(order).catch(() => null);

  return NextResponse.json({
    orderId: order.id,
    pin,
    amount: Number(order.amount),
    pages: order.pages,
    expiresAt: order.expires_at,
  });
}
