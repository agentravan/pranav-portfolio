import { bearer, json, route } from "@/lib/server/security";
import { fallbackEnabled, getAdmin } from "@/lib/server/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Server-side admin check used by the dashboard. 403 = signed in but NOT the admin → client signs out. */
export const GET = route(async (req) => {
  const admin = await getAdmin(req);
  if (admin) return json({ email: admin.email, method: admin.method });
  if (bearer(req)) return json({ error: "This account is not authorised." }, 403);
  return json({ error: "Unauthorized", fallbackEnabled: fallbackEnabled() }, 401);
});
