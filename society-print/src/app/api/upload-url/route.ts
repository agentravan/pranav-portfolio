import { randomUUID } from "node:crypto";
import { ALLOWED_TYPES, BUCKET } from "@/lib/supabase";
import { getServiceClient } from "@/lib/server/supabase-admin";
import { HttpError, assertSameOrigin, ipKey, json, parse, rateLimit, readJson, route } from "@/lib/server/security";
import { UploadUrlSchema } from "@/lib/server/validation";
import { issueTicket } from "@/lib/server/upload-ticket";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Mints a one-time signed upload token for a server-chosen UUID path.
 * Clients have NO direct storage insert rights; this route is the only way in.
 */
export const POST = route(async (req) => {
  assertSameOrigin(req);
  const { mime } = parse(UploadUrlSchema, await readJson(req, 512));
  await rateLimit(`upload:ip:${ipKey(req)}`, 8, 3600);
  await rateLimit("upload:global", 300, 3600);

  const path = `uploads/${randomUUID()}.${ALLOWED_TYPES[mime].ext}`;
  const { data, error } = await getServiceClient().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data?.token) throw new HttpError(503, "Upload service unavailable. Try again.");

  return json({ path, token: data.token, ticket: issueTicket(path, mime) });
});
