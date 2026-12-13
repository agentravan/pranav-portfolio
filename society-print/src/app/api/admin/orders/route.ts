import { BUCKET } from "@/lib/supabase";
import { getServiceClient } from "@/lib/server/supabase-admin";
import { HttpError, assertSameOrigin, json, parse, readJson, route } from "@/lib/server/security";
import { requireAdmin } from "@/lib/server/admin-auth";
import { AdminActionSchema } from "@/lib/server/validation";
import { verifyOrderPin } from "@/lib/server/pin";
import { eraseOrder } from "@/lib/server/purge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COLS =
  "id, customer_name, flat_no, phone, file_name, file_mime, file_size, pages, pages_verified, color_mode, sides, copies, binding, notes, amount, payment_method, payment_ref, payment_verified, status, pin_attempts, created_at, expires_at";

/** Admin order queue. Every request re-verifies the admin server-side. */
export const GET = route(async (req) => {
  await requireAdmin(req);
  const { data, error } = await getServiceClient()
    .from("orders")
    .select(COLS)
    .gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(error.message);
  return json({ orders: (data || []).map((o) => ({ ...o, amount: Number(o.amount) })) });
});

export const POST = route(async (req) => {
  assertSameOrigin(req);
  await requireAdmin(req);
  const a = parse(AdminActionSchema, await readJson(req, 512));
  const sb = getServiceClient();

  const { data: o, error: findErr } = await sb.from("orders").select("id, file_path, file_name, payment_verified").eq("id", a.id).maybeSingle();
  if (findErr) throw new Error(findErr.message);
  if (!o) throw new HttpError(404, "Order not found");

  switch (a.action) {
    case "status": {
      const { error } = await sb.from("orders").update({ status: a.status }).eq("id", a.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }
    case "complete": {
      await verifyOrderPin(sb, a.id, a.pin);
      const { error } = await sb.from("orders").update({ status: "completed", payment_verified: true }).eq("id", a.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }
    case "toggle_paid": {
      const { error } = await sb.from("orders").update({ payment_verified: !o.payment_verified }).eq("id", a.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }
    case "unlock": {
      const { error } = await sb.from("orders").update({ pin_attempts: 0 }).eq("id", a.id);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }
    case "delete": {
      await eraseOrder(sb, a.id);
      return json({ ok: true });
    }
    case "file_url": {
      const { data, error } = await sb.storage
        .from(BUCKET)
        .createSignedUrl(o.file_path, 60, a.download ? { download: o.file_name } : undefined);
      if (error || !data) throw new HttpError(404, "File not available");
      return json({ url: data.signedUrl });
    }
  }
});
