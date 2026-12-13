import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BUCKET } from "@/lib/supabase";

/** Upload tickets expire after 2h, so any unreferenced upload older than 3h can never become an order. */
const ORPHAN_AGE_MS = 3 * 60 * 60 * 1000;

/** Removes storage files queued by the DB trigger on order delete. */
export async function processPurgeQueue(sb: SupabaseClient) {
  let total = 0;
  for (let round = 0; round < 10; round++) {
    const { data, error } = await sb.from("storage_purge_queue").select("path").limit(500);
    if (error) throw new Error(`Queue read failed: ${error.message}`);
    if (!data?.length) break;
    const paths = data.map((r: { path: string }) => r.path);
    const { error: rmErr } = await sb.storage.from(BUCKET).remove(paths);
    if (rmErr) throw new Error(`Storage remove failed: ${rmErr.message}`);
    const { error: delErr } = await sb.from("storage_purge_queue").delete().in("path", paths);
    if (delErr) throw new Error(`Queue delete failed: ${delErr.message}`);
    total += paths.length;
    if (paths.length < 500) break;
  }
  return total;
}

/** Removes uploads never attached to an order (abandoned / abusive uploads). */
export async function purgeOrphanUploads(sb: SupabaseClient) {
  let removed = 0;
  for (let offset = 0; offset < 10000; offset += 1000) {
    const { data: files, error } = await sb.storage
      .from(BUCKET)
      .list("uploads", { limit: 1000, offset, sortBy: { column: "created_at", order: "asc" } });
    if (error) throw new Error(`List failed: ${error.message}`);
    if (!files?.length) break;
    const cutoff = Date.now() - ORPHAN_AGE_MS;
    const old = files.filter((f) => f.id && f.created_at && new Date(f.created_at).getTime() < cutoff).map((f) => `uploads/${f.name}`);
    if (old.length) {
      const { data: used, error: qErr } = await sb.from("orders").select("file_path").in("file_path", old);
      if (qErr) throw new Error(`Lookup failed: ${qErr.message}`);
      const usedSet = new Set((used || []).map((r: { file_path: string }) => r.file_path));
      const orphans = old.filter((p) => !usedSet.has(p));
      if (orphans.length) {
        const { error: rmErr } = await sb.storage.from(BUCKET).remove(orphans);
        if (rmErr) throw new Error(`Orphan remove failed: ${rmErr.message}`);
        removed += orphans.length;
      }
    }
    if (files.length < 1000 || old.length < files.length) break; // rest are newer than cutoff
  }
  return removed;
}

/** Deletes expired rows (trigger queues files), then flushes files + orphans + stale rate-limit rows. */
export async function purgeExpired(sb: SupabaseClient) {
  const { data: deleted, error } = await sb.from("orders").delete().lt("expires_at", new Date().toISOString()).select("id");
  if (error) throw new Error(`Row purge failed: ${error.message}`);
  const filesDeleted = await processPurgeQueue(sb);
  const orphanUploadsDeleted = await purgeOrphanUploads(sb);
  await sb.from("rate_limits").delete().lt("window_start", new Date(Date.now() - 86400000).toISOString());
  return { rowsDeleted: deleted?.length ?? 0, filesDeleted, orphanUploadsDeleted };
}

/** Instant Right-to-Erasure: delete row + file; queue keeps the path if storage is briefly unavailable. */
export async function eraseOrder(sb: SupabaseClient, orderId: string) {
  const { data, error } = await sb.from("orders").delete().eq("id", orderId).select("file_path").maybeSingle();
  if (error) throw new Error("Delete failed");
  if (!data) return;
  const { error: sErr } = await sb.storage.from(BUCKET).remove([data.file_path]);
  if (!sErr) await sb.from("storage_purge_queue").delete().eq("path", data.file_path);
}
