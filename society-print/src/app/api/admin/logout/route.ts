import { assertSameOrigin, json, route } from "@/lib/server/security";
import { clearSessionCookie } from "@/lib/server/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = route(async (req) => {
  assertSameOrigin(req);
  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie() });
});
