import { NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase";
import { checkOrderPin, requireAdmin } from "@/lib/server-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Admin hand-over: verify customer's 4-digit pickup PIN, then mark Completed. */
export async function POST(req: Request) {
  if (!(await requireAdmin(req))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const sb = getServiceClient();
  const res = await checkOrderPin(sb, String(b?.orderId || ""), String(b?.pin || ""));
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  const { error } = await sb
    .from("orders")
    .update({ status: "completed", payment_verified: true })
    .eq("id", res.order.id);
  if (error) return NextResponse.json({ error: "Update failed" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
