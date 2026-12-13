import { HttpError, assertSameOrigin, ipKey, json, parse, rateLimit, readJson, route, safeEqual } from "@/lib/server/security";
import { LoginSchema } from "@/lib/server/validation";
import { createSessionCookie, fallbackEnabled, verifyPassword } from "@/lib/server/admin-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** OPTIONAL fallback login. Disabled (404) unless ADMIN_FALLBACK_* + ADMIN_SESSION_SECRET are set. */
export const POST = route(async (req) => {
  if (!fallbackEnabled()) throw new HttpError(404, "Not found");
  assertSameOrigin(req);
  const { email, password } = parse(LoginSchema, await readJson(req, 1024));
  await rateLimit(`login:ip:${ipKey(req)}`, 5, 900);
  await rateLimit("login:global", 30, 3600);

  const expectedEmail = (process.env.ADMIN_FALLBACK_EMAIL as string).toLowerCase();
  const emailOk = safeEqual(email.toLowerCase(), expectedEmail);
  const pwOk = await verifyPassword(password, process.env.ADMIN_FALLBACK_PASSWORD_HASH as string); // always runs (no timing oracle)
  if (!emailOk || !pwOk) throw new HttpError(401, "Invalid credentials");

  return json({ ok: true }, 200, { "Set-Cookie": createSessionCookie(expectedEmail) });
});
