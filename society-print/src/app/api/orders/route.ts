import { ALLOWED_TYPES, BUCKET, MAX_FILE_BYTES } from "@/lib/supabase";
import { getServiceClient } from "@/lib/server/supabase-admin";
import { HttpError, assertSameOrigin, ipKey, json, parse, rateLimit, readJson, route } from "@/lib/server/security";
import { OrderSchema } from "@/lib/server/validation";
import { verifyTicket } from "@/lib/server/upload-ticket";
import { inspectFile, safeFileName } from "@/lib/server/file-validate";
import { generatePin, hashPin } from "@/lib/server/pin";
import { notifyAdmin } from "@/lib/server/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const b = parse(OrderSchema, await readJson(req, 4096));
  await rateLimit(`orders:ip:${ipKey(req)}`, 10, 3600);

  const ext = ALLOWED_TYPES[b.fileMime].ext;
  if (!b.filePath.endsWith(`.${ext}`) || !verifyTicket(b.ticket, b.filePath, b.fileMime))
    throw new HttpError(400, "Upload expired or invalid. Please re-upload your file.");

  const sb = getServiceClient();
  const reject = async (msg: string): Promise<never> => {
    await sb.storage.from(BUCKET).remove([b.filePath]);
    throw new HttpError(400, msg);
  };

  const { data: blob, error: dlErr } = await sb.storage.from(BUCKET).download(b.filePath);
  if (dlErr || !blob) throw new HttpError(400, "Uploaded file not found. Please re-upload.");
  if (blob.size < 1 || blob.size > MAX_FILE_BYTES) await reject("File must be between 1 byte and 25 MB.");
  const buf = Buffer.from(await blob.arrayBuffer());

  const inspection = await inspectFile(buf, b.fileMime);
  if (!inspection.ok) return await reject(inspection.reason);

  const pages = inspection.pages ?? b.pages;
  const pagesVerified = inspection.pages !== null;
  if (pages * b.copies > 5000) await reject("Order too large (max 5000 printed pages).");

  const id = crypto.randomUUID();
  const pin = generatePin();

  const { data: order, error } = await sb
    .from("orders")
    .insert({
      id,
      customer_name: b.name,
      flat_no: b.flatNo,
      phone: b.phone,
      file_path: b.filePath,
      file_name: safeFileName(b.fileName, ext),
      file_mime: b.fileMime,
      file_size: buf.length,
      pages,
      pages_verified: pagesVerified,
      color_mode: b.colorMode,
      sides: b.sides,
      copies: b.copies,
      binding: b.binding,
      notes: b.notes || null,
      payment_method: b.paymentMethod,
      payment_ref: b.paymentMethod === "online" ? b.paymentRef : null,
      pin_hash: hashPin(id, pin),
      consent_given: true,
    })
    .select("id, flat_no, pages, pages_verified, copies, color_mode, sides, binding, amount, payment_method, payment_ref")
    .single();

  if (error || !order) {
    if (error?.code === "23505") throw new HttpError(409, "This upload is already attached to an order.");
    throw new Error(`Order insert failed: ${error?.message}`);
  }

  await notifyAdmin({ ...order, amount: Number(order.amount) }).catch(() => null);

  return json({ orderId: order.id, pin, amount: Number(order.amount), pages: order.pages, pagesVerified }, 201);
});
