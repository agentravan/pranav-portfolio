import { shortCode } from "@/lib/supabase";
import { getServiceClient } from "@/lib/server/supabase-admin";
import { HttpError, assertSameOrigin, ipKey, json, parse, rateLimit, readJson, route } from "@/lib/server/security";
import { TrackSchema } from "@/lib/server/validation";
import { verifyOrderPin } from "@/lib/server/pin";
import { eraseOrder } from "@/lib/server/purge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function authorise(req: Request) {
  assertSameOrigin(req);
  const { orderId, pin } = parse(TrackSchema, await readJson(req, 256));
  await rateLimit(`track:ip:${ipKey(req)}`, 40, 600);
  await rateLimit(`track:order:${orderId}`, 20, 600);
  const sb = getServiceClient();
  await verifyOrderPin(sb, orderId, pin);
  return { sb, orderId };
}

/** Fetch own order (orderId + PIN). Returns only non-sensitive fields; no phone, no file path. */
export const POST = route(async (req) => {
  const { sb, orderId } = await authorise(req);
  const { data: o, error } = await sb
    .from("orders")
    .select("id, status, flat_no, file_name, pages, copies, color_mode, sides, binding, amount, payment_method, payment_verified, created_at, expires_at")
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!o) throw new HttpError(401, "Order ID or PIN is incorrect, or the order has been deleted.");
  return json({
    id: o.id,
    code: shortCode(o.id),
    status: o.status,
    flatNo: o.flat_no,
    fileName: o.file_name,
    pages: o.pages,
    copies: o.copies,
    colorMode: o.color_mode,
    sides: o.sides,
    binding: o.binding,
    amount: Number(o.amount),
    paymentMethod: o.payment_method,
    paymentVerified: o.payment_verified,
    createdAt: o.created_at,
    expiresAt: o.expires_at,
  });
});

/** DPDP Right to Erasure — deletes DB row AND storage object immediately (orderId + PIN). */
export const DELETE = route(async (req) => {
  const { sb, orderId } = await authorise(req);
  await eraseOrder(sb, orderId);
  return json({ ok: true, erasedAt: new Date().toISOString() });
});
