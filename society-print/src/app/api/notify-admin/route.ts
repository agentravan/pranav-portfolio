import { getServiceClient } from "@/lib/server/supabase-admin";
import { HttpError, isCronAuthorized, json, parse, readJson, route } from "@/lib/server/security";
import { getAdmin } from "@/lib/server/admin-auth";
import { notifyAdmin } from "@/lib/server/notify";
import { uuidSchema } from "@/lib/server/validation";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Re-send an admin alert. Auth: Bearer CRON_SECRET (server-to-server) OR verified admin session. */
export const POST = route(async (req) => {
  if (!isCronAuthorized(req) && !(await getAdmin(req))) throw new HttpError(401, "Unauthorized");
  const { orderId } = parse(z.object({ orderId: uuidSchema }).strict(), await readJson(req, 256));
  const { data: o, error } = await getServiceClient()
    .from("orders")
    .select("id, flat_no, pages, pages_verified, copies, color_mode, sides, binding, amount, payment_method, payment_ref")
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!o) throw new HttpError(404, "Order not found");
  const r = await notifyAdmin({ ...o, amount: Number(o.amount) });
  return json({ ok: r.failed === 0, ...r });
});
