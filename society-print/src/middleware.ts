import { NextResponse, type NextRequest } from "next/server";

/** Per-request nonce-based Content-Security-Policy for all HTML pages. */
export function middleware(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV !== "production";
  let supaHttp = "";
  let supaWs = "";
  try {
    const u = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "");
    supaHttp = u.origin;
    supaWs = `wss://${u.host}`;
  } catch {}
  const isAdmin = req.nextUrl.pathname.startsWith("/admin");

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self' ${supaHttp} ${supaWs}`.trim(),
    // Admin prints PDFs/images via same-origin blob: iframes (Chrome's PDF viewer needs object-src blob:)
    isAdmin ? "frame-src 'self' blob:" : "frame-src 'none'",
    isAdmin ? "object-src blob:" : "object-src 'none'",
    "worker-src 'self' blob:",
    "media-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "manifest-src 'self'",
    dev ? "" : "upgrade-insecure-requests",
  ]
    .filter(Boolean)
    .join("; ");

  const reqHeaders = new Headers(req.headers);
  reqHeaders.set("x-nonce", nonce);
  reqHeaders.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers: reqHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  return res;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|robots.txt).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
