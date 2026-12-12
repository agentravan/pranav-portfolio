import { NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase";
import { notifyAdmin } from "@/lib/notify";
import { UUID_RE, isCronAuthorized, requireAdmin } from "@/lib/server-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Re-send admin alert for an order.
 * Auth: Bearer CRON_SECRET (server-to-server) OR admin Supabase JWT.
 * New orders trigger notifyAdmin() directly inside /api/orders.
 */
export async function POST(req: Request) {
  if (!isCronAuthorized(req) && !(await requireAdmin(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const orderId = String(body?.orderId || "");
  if (!UUID_RE.test(orderId)) return NextResponse.json({ error: "Invalid orderId" }, { status: 400 });

  const sb = getServiceClient();
  const { data: o, error } = await sb
    .from("orders")
    .select("id, flat_no, pages, copies, color_mode, sides, binding, amount, payment_method, payment_ref")
    .eq("id", orderId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Lookup failed" }, { status: 500 });
  if (!o) return NextResponse.json({ error: "Order not found" }, { status: 404 });

  const result = await notifyAdmin(o);
  return NextResponse.json({ ok: result.failed.length === 0, ...result });
}
