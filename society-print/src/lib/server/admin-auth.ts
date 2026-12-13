import "server-only";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { getServiceClient } from "./supabase-admin";
import { HttpError, bearer, hmac, safeEqual } from "./security";

/** The ONLY admin identity accepted for Google OAuth. Not a secret; enforced server-side. */
export const PRIMARY_ADMIN_EMAIL = "teamwork.gurugram@gmail.com";

export type Admin = { email: string; method: "google" | "fallback" };

const COOKIE = "sp_admin";
const COOKIE_PATH = "/api/admin";
const SESSION_TTL = 8 * 60 * 60;
const BANNED_PASSWORDS = new Set(["admin123!@#", "admin123", "password", "password123", "admin@123", "12345678"]);
const scrypt = promisify(crypto.scrypt) as (
  pw: string | Buffer,
  salt: Buffer,
  len: number,
  opts: crypto.ScryptOptions
) => Promise<Buffer>;

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1] || "", "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * Google admin: token is validated by Supabase Auth (signature + expiry + revocation),
 * then we require: exact email, confirmed, ONLY a Google identity on the account
 * (blocks "pre-register the admin email with a password" takeover), and that this
 * session was established via OAuth (amr).
 */
async function verifyGoogleAdmin(token: string): Promise<Admin | null> {
  if (token.length > 4096) return null;
  const { data, error } = await getServiceClient().auth.getUser(token);
  const u = data?.user;
  if (error || !u) return null;

  const email = (u.email || "").toLowerCase();
  const identities = u.identities || [];
  const onlyGoogle = identities.length > 0 && identities.every((i) => i.provider === "google");
  const googleEmailOk = identities.some(
    (i) =>
      i.provider === "google" &&
      String(i.identity_data?.email || "").toLowerCase() === PRIMARY_ADMIN_EMAIL &&
      i.identity_data?.email_verified !== false
  );
  const amr = decodeJwtPayload(token)?.amr;
  const viaOAuth = Array.isArray(amr) && amr.some((a) => (a as { method?: string })?.method === "oauth");

  if (email !== PRIMARY_ADMIN_EMAIL || !u.email_confirmed_at || !onlyGoogle || !googleEmailOk || !viaOAuth) return null;
  return { email, method: "google" };
}

// ---------------------------------------------------------------- fallback login

export function fallbackEnabled() {
  return (
    !!process.env.ADMIN_FALLBACK_EMAIL &&
    !!process.env.ADMIN_FALLBACK_PASSWORD_HASH &&
    (process.env.ADMIN_SESSION_SECRET?.length ?? 0) >= 32
  );
}

const sessionSig = (payload: string) =>
  hmac(process.env.ADMIN_SESSION_SECRET as string, `sp_admin.v1.${payload}`).toString("base64url");

function cookieAttrs(maxAge: number) {
  return `Path=${COOKIE_PATH}; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export function createSessionCookie(email: string) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({ e: email.toLowerCase(), iat: now, exp: now + SESSION_TTL, n: crypto.randomBytes(9).toString("base64url") })
  ).toString("base64url");
  return `${COOKIE}=${payload}.${sessionSig(payload)}; ${cookieAttrs(SESSION_TTL)}`;
}

export const clearSessionCookie = () => `${COOKIE}=; ${cookieAttrs(0)}`;

function readCookie(req: Request, name: string) {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

function verifyFallbackCookie(req: Request): Admin | null {
  if (!fallbackEnabled()) return null;
  const raw = readCookie(req, COOKIE);
  if (!raw || raw.length > 1024) return null;
  const [payload, sig] = raw.split(".");
  if (!payload || !sig || !safeEqual(sig, sessionSig(payload))) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { e?: string; exp?: number };
    const expected = (process.env.ADMIN_FALLBACK_EMAIL as string).toLowerCase();
    if (!p.e || !p.exp || p.exp < Math.floor(Date.now() / 1000) || !safeEqual(p.e, expected)) return null;
    return { email: p.e, method: "fallback" };
  } catch {
    return null;
  }
}

/** Hash format: scrypt:N:r:p:saltB64url:hashB64url (generate with scripts/hash-password.mjs). */
export async function verifyPassword(password: string, stored: string) {
  const parts = stored.split(":");
  const dummySalt = Buffer.alloc(16);
  let N = 32768, r = 8, p = 1, salt = dummySalt, expected = Buffer.alloc(64);
  let wellFormed = false;
  if (parts.length === 6 && parts[0] === "scrypt") {
    N = Number(parts[1]); r = Number(parts[2]); p = Number(parts[3]);
    salt = Buffer.from(parts[4], "base64url");
    expected = Buffer.from(parts[5], "base64url");
    wellFormed = N >= 16384 && N <= 1048576 && (N & (N - 1)) === 0 && r >= 8 && r <= 32 && p >= 1 && p <= 4 && salt.length >= 16 && expected.length >= 32;
  }
  if (!wellFormed) { N = 32768; r = 8; p = 1; salt = dummySalt; expected = Buffer.alloc(64); }
  const derived = await scrypt(password.normalize("NFKC"), salt, expected.length, { N, r, p, maxmem: 256 * N * r });
  const match = crypto.timingSafeEqual(derived, expected);
  return wellFormed && match && !BANNED_PASSWORDS.has(password.toLowerCase());
}

// ---------------------------------------------------------------- entry points

export async function getAdmin(req: Request): Promise<Admin | null> {
  const token = bearer(req);
  if (token) return verifyGoogleAdmin(token);
  return verifyFallbackCookie(req);
}

export async function requireAdmin(req: Request): Promise<Admin> {
  const a = await getAdmin(req);
  if (!a) throw new HttpError(401, "Unauthorized");
  return a;
}
