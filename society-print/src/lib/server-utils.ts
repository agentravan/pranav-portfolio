import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ADMIN_EMAIL, BUCKET, getServiceClient } from "./supabase";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const PIN_RE = /^\d{4}$/;
export const MAX_PIN_ATTEMPTS = 5;

function pepper() {
  const p = process.env.PIN_PEPPER;
  if (!p || p.length < 16) throw new Error("PIN_PEPPER missing/too short");
  return p;
}

export const generatePin = () => crypto.randomInt(0, 10000).toString().padStart(4, "0");

export const hashPin = (orderId: string, pin: string) =>
  crypto.createHmac("sha256", pepper()).update(`${orderId}:${pin}`).digest("hex");

export function verifyPinHash(orderId: string, pin: string, hash: string | null) {
  if (!hash) return false;
  const a = Buffer.from(hashPin(orderId, pin), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function bearer(req: Request) {
  return (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
}

export function isCronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  const token = bearer(req);
  return !!secret && !!token && safeEqual(token, secret);
}

/** Verifies Supabase JWT and enforces single-owner email whitelist. */
export async function requireAdmin(req: Request) {
  const token = bearer(req);
  if (!token || !ADMIN_EMAIL) return null;
  const sb = getServiceClient();
  const { data, error } = await sb.auth.getUser(token);
  const email = data.user?.email?.toLowerCase();
  if (error || !email || email !== ADMIN_EMAIL) return null;
  return data.user;
}

type PinCheck =
  | { ok: true; order: Record<string, unknown> & { id: string; file_path: string } }
  | { ok: false; status: number; error: string };

/** Looks up order by id+PIN with brute-force lockout. */
export async function checkOrderPin(sb: SupabaseClient, orderId: string, pin: string): Promise<PinCheck> {
  if (!UUID_RE.test(orderId) || !PIN_RE.test(pin)) return { ok: false, status: 400, error: "Invalid order ID or PIN" };
  const { data, error } = await sb.from("orders").select("*").eq("id", orderId).maybeSingle();
  if (error) return { ok: false, status: 500, error: "Lookup failed" };
  if (!data) return { ok: false, status: 404, error: "Order not found or already deleted" };
  if (data.pin_attempts >= MAX_PIN_ATTEMPTS)
    return { ok: false, status: 423, error: "Too many wrong PIN attempts. Order locked — contact the print desk." };
  if (!verifyPinHash(orderId, pin, data.pin_hash)) {
    await sb.from("orders").update({ pin_attempts: data.pin_attempts + 1 }).eq("id", orderId);
    const left = MAX_PIN_ATTEMPTS - data.pin_attempts - 1;
    return { ok: false, status: 401, error: `Wrong PIN. ${Math.max(left, 0)} attempt(s) left.` };
  }
  if (data.pin_attempts > 0) await sb.from("orders").update({ pin_attempts: 0 }).eq("id", orderId);
  return { ok: true, order: data };
}

/** Removes queued storage files (queued by DB trigger on order delete). */
export async function processPurgeQueue(sb: SupabaseClient) {
  const { data } = await sb.from("storage_purge_queue").select("path").limit(500);
  if (!data?.length) return 0;
  const paths = data.map((r: { path: string }) => r.path);
  const { error } = await sb.storage.from(BUCKET).remove(paths);
  if (error) throw new Error(`Storage remove failed: ${error.message}`);
  await sb.from("storage_purge_queue").delete().in("path", paths);
  return paths.length;
}

/** Removes uploads never attached to an order (abandoned checkouts) after 6h. */
export async function purgeOrphanUploads(sb: SupabaseClient) {
  const { data: files } = await sb.storage
    .from(BUCKET)
    .list("uploads", { limit: 1000, sortBy: { column: "created_at", order: "asc" } });
  if (!files?.length) return 0;
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  const old = files
    .filter((f) => f.id && f.created_at && new Date(f.created_at).getTime() < cutoff)
    .map((f) => `uploads/${f.name}`);
  if (!old.length) return 0;
  const { data: used } = await sb.from("orders").select("file_path").in("file_path", old);
  const usedSet = new Set((used || []).map((r: { file_path: string }) => r.file_path));
  const orphans = old.filter((p) => !usedSet.has(p));
  if (!orphans.length) return 0;
  const { error } = await sb.storage.from(BUCKET).remove(orphans);
  if (error) throw new Error(`Orphan remove failed: ${error.message}`);
  return orphans.length;
}

/** Instant right-to-erasure: delete DB row + storage file. */
export async function eraseOrder(sb: SupabaseClient, orderId: string, filePath: string) {
  const { error } = await sb.from("orders").delete().eq("id", orderId);
  if (error) throw new Error("Delete failed");
  const { error: sErr } = await sb.storage.from(BUCKET).remove([filePath]);
  if (!sErr) await sb.from("storage_purge_queue").delete().eq("path", filePath);
}
