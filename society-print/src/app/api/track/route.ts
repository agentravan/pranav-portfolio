import { NextResponse } from "next/server";
import { getServiceClient, shortCode } from "@/lib/supabase";
import { checkOrderPin, eraseOrder } from "@/lib/server-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store, max-age=0" };

async function parse(req: Request) {
  const b = await req.json().catch(() => ({}));
  return { orderId: String(b?.orderId || ""), pin: String(b?.pin || "") };
}

/** Fetch own order (orderId + PIN). */
export async function POST(req: Request) {
  const { orderId, pin } = await parse(req);
  const sb = getServiceClient();
  const res = await checkOrderPin(sb, orderId, pin);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status, headers: noStore });
  const o = res.order as typeof res.order & { amount: number };
  return NextResponse.json(
    {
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
      updatedAt: o.updated_at,
      expiresAt: o.expires_at,
    },
    { headers: noStore }
  );
}

/** DPDP Right to Erasure — instant delete of file + record (orderId + PIN). */
export async function DELETE(req: Request) {
  const { orderId, pin } = await parse(req);
  const sb = getServiceClient();
  const res = await checkOrderPin(sb, orderId, pin);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status, headers: noStore });
  try {
    await eraseOrder(sb, res.order.id, res.order.file_path);
    return NextResponse.json({ ok: true, erasedAt: new Date().toISOString() }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: "Erasure failed. Try again." }, { status: 500, headers: noStore });
  }
}
