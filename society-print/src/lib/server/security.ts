import "server-only";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { getServiceClient } from "./supabase-admin";

export class HttpError extends Error {
  constructor(public status: number, message: string, public headers?: Record<string, string>) {
    super(message);
  }
}

const NO_STORE = { "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff" };

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

/** Wraps a route handler: maps HttpError → JSON, hides internal errors. */
export function route(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, e.headers);
      console.error("[api]", req.method, new URL(req.url).pathname, (e as Error)?.message);
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  };
}

/** Reads a required secret; refuses short/missing values (fail closed). */
export function secret(name: string, min = 32): string {
  const v = process.env[name];
  if (!v || v.length < min) throw new Error(`${name} missing or shorter than ${min} chars`);
  return v;
}

export const hmac = (key: string, data: string) => crypto.createHmac("sha256", key).update(data).digest();

/** Constant-time string compare that does not leak length. */
export function safeEqual(a: string, b: string) {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

export function bearer(req: Request) {
  const h = req.headers.get("authorization") || "";
  return /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, "").trim() : "";
}

/** Vercel sets x-real-ip / x-forwarded-for from the edge (client cannot spoof past the edge). */
export function clientIp(req: Request) {
  const h = req.headers;
  return (h.get("x-real-ip") || h.get("x-forwarded-for")?.split(",")[0] || "0.0.0.0").trim().slice(0, 64);
}

/** Privacy: IPs are stored only as keyed hashes (DPDP data minimisation). */
export const ipKey = (req: Request) => hmac(secret("PIN_PEPPER"), `ip|${clientIp(req)}`).toString("base64url").slice(0, 22);

/** Durable, atomic fixed-window limiter backed by Postgres. Fails CLOSED. */
export async function rateLimit(key: string, limit: number, windowSec: number) {
  const { data, error } = await getServiceClient().rpc("rate_limit_hit", {
    p_key: key,
    p_limit: limit,
    p_window_seconds: windowSec,
  });
  if (error) throw new HttpError(503, "Service busy. Please try again shortly.");
  if (data !== true)
    throw new HttpError(429, "Too many requests. Please wait and try again.", { "Retry-After": String(windowSec) });
}

/** CSRF / cross-origin defence for state-changing routes. */
export function assertSameOrigin(req: Request) {
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") throw new HttpError(403, "Cross-site request blocked");
  const origin = req.headers.get("origin");
  if (!origin) return;
  const allowed = new Set<string>();
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (site) {
    try {
      allowed.add(new URL(site).origin);
    } catch {}
  }
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (host) {
    allowed.add(`https://${host}`);
    if (process.env.NODE_ENV !== "production") allowed.add(`http://${host}`);
  }
  if (!allowed.has(origin)) throw new HttpError(403, "Origin not allowed");
}

/** Strict JSON body reader: content-type + size cap. */
export async function readJson(req: Request, max = 8192): Promise<unknown> {
  const ct = (req.headers.get("content-type") || "").toLowerCase();
  if (!ct.startsWith("application/json")) throw new HttpError(415, "Content-Type must be application/json");
  const len = Number(req.headers.get("content-length") || "0");
  if (len > max) throw new HttpError(413, "Request too large");
  const text = await req.text();
  if (Buffer.byteLength(text) > max) throw new HttpError(413, "Request too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

export function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message || "Invalid input");
  return r.data;
}

/** Cron / server-to-server auth via CRON_SECRET (timing-safe, fail closed if unset). */
export function isCronAuthorized(req: Request) {
  const s = process.env.CRON_SECRET;
  const t = bearer(req);
  return !!s && s.length >= 32 && !!t && safeEqual(t, s);
}
