import { getServiceClient } from "@/lib/server/supabase-admin";
import { HttpError, isCronAuthorized, json, route } from "@/lib/server/security";
import { purgeExpired } from "@/lib/server/purge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 48-hour hard purge (DPDP storage limitation). Removes expired rows, their files,
 * orphan uploads and stale rate-limit rows.
 * Callers: Vercel Cron (GET, auto Bearer CRON_SECRET) and Supabase pg_cron + pg_net (POST, hourly).
 */
const handler = route(async (req) => {
  if (!isCronAuthorized(req)) throw new HttpError(401, "Unauthorized");
  const result = await purgeExpired(getServiceClient());
  return json({ ok: true, ...result, at: new Date().toISOString() });
});

export const GET = handler;
export const POST = handler;
