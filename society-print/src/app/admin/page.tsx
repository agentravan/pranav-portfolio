"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  AlertCircle,
  BadgeCheck,
  BellRing,
  CheckCircle2,
  Download,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  PackageCheck,
  Printer,
  RefreshCw,
  Save,
  Settings as SettingsIcon,
  ShieldAlert,
  Trash2,
  Unlock,
} from "lucide-react";
import { SITE_URL, getBrowserClient, shortCode, type AdminOrder, type OrderStatus, type Settings } from "@/lib/supabase";
import { inr } from "@/lib/pricing";

type Api = <T = unknown>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;

const STATUS_STYLE: Record<OrderStatus, string> = {
  pending: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
  printing: "bg-sky-50 text-sky-800 ring-1 ring-sky-200",
  ready: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200",
  completed: "bg-slate-100 text-slate-600 ring-1 ring-slate-200",
};

const ago = (iso: string) => {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  return `${Math.floor(m / 60)}h ${m % 60}m ago`;
};

function beep() {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 988;
    g.gain.setValueAtTime(0.2, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.6);
  } catch {}
}

export default function AdminPage() {
  const sb = useMemo(() => getBrowserClient(), []);
  const [session, setSession] = useState<Session | null>(null);
  const [state, setState] = useState<"loading" | "login" | "ready">("loading");
  const [admin, setAdmin] = useState<{ email: string; method: string } | null>(null);
  const [fallback, setFallback] = useState(false);
  const [denied, setDenied] = useState("");

  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  const api: Api = useCallback(async (path, init) => {
    const headers: Record<string, string> = {};
    if (init?.body !== undefined) headers["Content-Type"] = "application/json";
    const token = sessionRef.current?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path, {
      method: init?.method || "GET",
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) setState("login");
    if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, data });
    return data;
  }, []);

  /** Server decides who is admin — client UI never trusts its own checks. */
  const verify = useCallback(
    async (s: Session | null) => {
      sessionRef.current = s;
      setSession(s);
      try {
        const me = await api<{ email: string; method: string }>("/api/admin/me");
        setAdmin(me);
        setState("ready");
      } catch (e) {
        const err = e as Error & { status?: number; data?: { fallbackEnabled?: boolean } };
        if (err.status === 403) {
          await sb.auth.signOut();
          sessionRef.current = null;
          setSession(null);
          setDenied(`${s?.user?.email ?? "This account"} is not authorised. You have been signed out.`);
        }
        setFallback(!!err.data?.fallbackEnabled);
        setAdmin(null);
        setState("login");
      }
    },
    [api, sb]
  );

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => verify(data.session));
    const { data: sub } = sb.auth.onAuthStateChange((event, s) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") setTimeout(() => verify(s), 0);
      else if (event === "TOKEN_REFRESHED") {
        sessionRef.current = s;
        setSession(s);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [sb, verify]);

  async function signOut() {
    await sb.auth.signOut().catch(() => null);
    await fetch("/api/admin/logout", { method: "POST", credentials: "same-origin" }).catch(() => null);
    sessionRef.current = null;
    setSession(null);
    setAdmin(null);
    setState("login");
  }

  if (state === "loading")
    return <div className="grid min-h-dvh place-items-center"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>;

  if (state === "login" || !admin)
    return <Login sb={sb} fallback={fallback} denied={denied} onFallbackOk={() => verify(null)} />;

  return <Dashboard api={api} admin={admin} onSignOut={signOut} />;
}

function Login({
  sb,
  fallback,
  denied,
  onFallbackOk,
}: {
  sb: ReturnType<typeof getBrowserClient>;
  fallback: boolean;
  denied: string;
  onFallbackOk: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const google = () =>
    sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/admin`, queryParams: { prompt: "select_account" } },
    });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
        credentials: "same-origin",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Login failed");
      setPassword("");
      onFallbackOk();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div className="card w-full max-w-sm p-6">
        <div className="text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl bg-emerald-600 text-white"><Printer className="h-6 w-6" /></div>
          <h1 className="text-lg font-extrabold">Print Desk Admin</h1>
          <p className="mt-1 text-sm text-slate-500">Restricted to the authorised owner account.</p>
        </div>
        {denied && (
          <p className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> {denied}
          </p>
        )}
        <button onClick={google} className="btn-ghost mt-5 w-full py-3">
          <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
          Sign in with Google
        </button>

        {fallback && (
          <form onSubmit={submit} className="mt-5 space-y-3 border-t border-slate-200 pt-5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><KeyRound className="h-3.5 w-3.5" /> Backup login</p>
            <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Admin email" className="input" />
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" className="input" />
            {err && <p className="text-sm text-red-600">{err}</p>}
            <button disabled={busy} className="btn-primary w-full">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />} Sign in</button>
          </form>
        )}
      </div>
    </main>
  );
}

function Dashboard({ api, admin, onSignOut }: { api: Api; admin: { email: string; method: string }; onSignOut: () => void }) {
  const [tab, setTab] = useState<"queue" | "done" | "settings">("queue");
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [printing, setPrinting] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const blobRef = useRef("");
  const knownIds = useRef<Set<string> | null>(null);

  const flash = useCallback((type: "ok" | "err", msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  }, []);

  const load = useCallback(async () => {
    try {
      const { orders: list } = await api<{ orders: AdminOrder[] }>("/api/admin/orders");
      if (knownIds.current && list.some((o) => !knownIds.current!.has(o.id))) beep();
      knownIds.current = new Set(list.map((o) => o.id));
      setOrders(list);
    } catch (e) {
      flash("err", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api, flash]);

  useEffect(() => {
    load();
    const iv = setInterval(() => document.visibilityState === "visible" && load(), 10000);
    const onVis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load]);

  useEffect(() => () => { if (blobRef.current) URL.revokeObjectURL(blobRef.current); }, []);

  const active = orders.filter((o) => o.status !== "completed");
  const done = orders.filter((o) => o.status === "completed");

  async function act(o: AdminOrder, body: Record<string, unknown>, okMsg: string, key: string) {
    setBusy(o.id + key);
    try {
      await api("/api/admin/orders", { method: "POST", body: { id: o.id, ...body } });
      flash("ok", okMsg);
      load();
    } catch (e) {
      flash("err", (e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const setStatus = (o: AdminOrder, status: "printing" | "ready") =>
    act(o, { action: "status", status }, `#${shortCode(o.id)} → ${status}`, status);

  function complete(o: AdminOrder) {
    const pin = window.prompt(`Enter customer's 4-digit pickup PIN for #${shortCode(o.id)}`)?.trim();
    if (!pin) return;
    if (!/^\d{4}$/.test(pin)) return flash("err", "PIN must be 4 digits");
    act(o, { action: "complete", pin }, `#${shortCode(o.id)} handed over`, "completed");
  }

  async function fileUrl(o: AdminOrder, download: boolean) {
    const { url } = await api<{ url: string }>("/api/admin/orders", { method: "POST", body: { action: "file_url", id: o.id, download } });
    return url;
  }

  async function download(o: AdminOrder) {
    try {
      const url = await fileUrl(o, true);
      const a = document.createElement("a");
      a.href = url;
      a.rel = "noopener noreferrer";
      a.click();
    } catch (e) {
      flash("err", (e as Error).message);
    }
  }

  async function printNow(o: AdminOrder) {
    if (o.file_mime.includes("wordprocessingml")) {
      flash("err", "DOCX can't print in-browser. Downloading — open in Word/Docs and print.");
      return download(o);
    }
    setPrinting(true);
    try {
      const res = await fetch(await fileUrl(o, false), { credentials: "omit", referrerPolicy: "no-referrer" });
      if (!res.ok) throw new Error("File fetch failed");
      // Force the verified MIME type (never trust stored content-type)
      const typed = new Blob([await res.blob()], { type: o.file_mime });
      if (blobRef.current) URL.revokeObjectURL(blobRef.current);
      const objUrl = URL.createObjectURL(typed);
      blobRef.current = objUrl;
      const frame = frameRef.current!;
      frame.onload = () => {
        setTimeout(() => {
          try {
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
          } catch {
            window.open(objUrl, "_blank", "noopener");
          }
          setPrinting(false);
        }, 400);
      };
      if (o.file_mime.startsWith("image/")) {
        frame.removeAttribute("src");
        frame.srcdoc = `<!doctype html><html><head><style>@page{margin:8mm}html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100vh;object-fit:contain}</style></head><body><img alt="" src="${objUrl}"></body></html>`;
      } else {
        frame.removeAttribute("srcdoc");
        frame.src = objUrl;
      }
      if (o.status === "pending") setStatus(o, "printing");
    } catch (e) {
      setPrinting(false);
      flash("err", (e as Error).message);
    }
  }

  function remove(o: AdminOrder) {
    if (!window.confirm(`Permanently delete #${shortCode(o.id)} and its file?`)) return;
    act(o, { action: "delete" }, "Deleted", "del");
  }

  function whatsapp(o: AdminOrder) {
    if (!/^[6-9]\d{9}$/.test(o.phone)) return flash("err", "Invalid phone on order");
    const site = SITE_URL || window.location.origin;
    const msg =
      o.status === "ready"
        ? `Hi ${o.customer_name}, your print order #${shortCode(o.id)} is READY for pickup at the society print desk. Please show your 4-digit PIN. Amount: Rs ${o.amount}. Track: ${site}/track/${o.id}`
        : `Hi ${o.customer_name}, update on your print order #${shortCode(o.id)}: ${o.status.toUpperCase()}. Track live: ${site}/track/${o.id}`;
    window.open(`https://wa.me/91${o.phone}?text=${encodeURIComponent(msg)}`, "_blank", "noopener,noreferrer");
  }

  const list = tab === "queue" ? active : done;

  return (
    <main className="mx-auto max-w-6xl px-4 pb-12 pt-5">
      <header className="mb-5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-600 text-white"><Printer className="h-5 w-5" /></div>
          <div>
            <h1 className="text-lg font-extrabold leading-tight">Print Desk</h1>
            <p className="text-xs text-slate-500">{admin.email} · {admin.method === "google" ? "Google" : "Backup login"}</p>
          </div>
        </div>
        <div className="ml-auto flex gap-2">
          <button onClick={load} className="btn-ghost px-3" aria-label="Refresh"><RefreshCw className="h-4 w-4" /></button>
          <button onClick={onSignOut} className="btn-ghost px-3"><LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Sign out</span></button>
        </div>
      </header>

      <div className="mb-5 grid grid-cols-3 gap-3">
        {[
          { k: "Pending", v: orders.filter((o) => o.status === "pending").length, c: "text-amber-700" },
          { k: "Printing", v: orders.filter((o) => o.status === "printing").length, c: "text-sky-700" },
          { k: "Ready", v: orders.filter((o) => o.status === "ready").length, c: "text-emerald-700" },
        ].map((s) => (
          <div key={s.k} className="card p-3 sm:p-4">
            <p className="text-xs font-semibold text-slate-500">{s.k}</p>
            <p className={`text-2xl font-extrabold tabular-nums ${s.c}`}>{s.v}</p>
          </div>
        ))}
      </div>

      <nav className="mb-4 flex gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {([
          ["queue", `Live Queue (${active.length})`],
          ["done", `Completed (${done.length})`],
          ["settings", "Settings"],
        ] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition ${tab === k ? "bg-emerald-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
            {k === "settings" && <SettingsIcon className="mr-1 inline h-4 w-4" />}
            {label}
          </button>
        ))}
      </nav>

      {tab === "settings" ? (
        <SettingsPanel api={api} flash={flash} />
      ) : loading ? (
        <div className="card grid place-items-center p-10"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>
      ) : list.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-500">{tab === "queue" ? "No active orders. New orders appear here within 10 seconds." : "No completed orders in the retention window."}</div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.map((o) => (
            <article key={o.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-base font-extrabold">#{shortCode(o.id)}</span>
                    <span className={`chip ${STATUS_STYLE[o.status]}`}>{o.status}</span>
                    {o.pin_attempts >= 5 && <span className="chip bg-red-50 text-red-700 ring-1 ring-red-200"><Lock className="h-3 w-3" /> PIN locked</span>}
                  </div>
                  <p className="mt-0.5 truncate text-sm font-semibold text-slate-800">{o.customer_name} · Flat {o.flat_no}</p>
                  <p className="text-xs text-slate-500">+91 {o.phone} · {ago(o.created_at)}</p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-extrabold tabular-nums">{inr(o.amount)}</p>
                  <button
                    onClick={() => act(o, { action: "toggle_paid" }, "Payment status updated", "paid")}
                    className={`chip mt-0.5 ${o.payment_verified ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : "bg-slate-100 text-slate-600 ring-1 ring-slate-200"}`}
                    title="Toggle payment verified"
                  >
                    {o.payment_verified ? <BadgeCheck className="h-3.5 w-3.5" /> : null}
                    {o.payment_method === "online" ? (o.payment_verified ? "UPI verified" : "UPI · verify") : o.payment_verified ? "Paid" : "Collect at pickup"}
                  </button>
                </div>
              </div>

              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[13px]">
                <p className="truncate font-semibold text-slate-800">{o.file_name}</p>
                <p className="mt-0.5 text-slate-600">
                  <b>{o.pages}</b> pg{!o.pages_verified && <span className="ml-1 rounded bg-amber-100 px-1 text-[11px] font-bold text-amber-800">self-declared — verify</span>} × <b>{o.copies}</b> ·{" "}
                  <b className={o.color_mode === "color" ? "text-fuchsia-700" : ""}>{o.color_mode === "color" ? "COLOUR" : "B&W"}</b> · {o.sides === "double" ? "Double-sided" : "Single-sided"}
                  {o.binding && " · Spiral"}
                </p>
                {o.payment_ref && <p className="mt-0.5 text-slate-600">UTR: <span className="font-mono font-semibold">{o.payment_ref}</span></p>}
                {o.notes && <p className="mt-1 break-words rounded-lg bg-amber-50 px-2 py-1 text-amber-900">Note: {o.notes}</p>}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={() => printNow(o)} disabled={printing} className="btn-primary">
                  {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} Print
                </button>
                <button onClick={() => download(o)} className="btn-ghost"><Download className="h-4 w-4" /> Download</button>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2">
                <button onClick={() => setStatus(o, "printing")} disabled={o.status === "printing" || !!busy}
                  className={`btn border text-xs ${o.status === "printing" ? "border-sky-300 bg-sky-50 text-sky-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
                  <Printer className="h-3.5 w-3.5" /> Printing
                </button>
                <button onClick={() => setStatus(o, "ready")} disabled={o.status === "ready" || !!busy}
                  className={`btn border text-xs ${o.status === "ready" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
                  <BellRing className="h-3.5 w-3.5" /> Ready
                </button>
                <button onClick={() => complete(o)} disabled={o.status === "completed" || !!busy}
                  className={`btn border text-xs ${o.status === "completed" ? "border-slate-300 bg-slate-100 text-slate-600" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
                  <PackageCheck className="h-3.5 w-3.5" /> Completed
                </button>
              </div>

              <div className="mt-2 flex gap-2">
                <button onClick={() => whatsapp(o)} className="btn flex-1 border border-[#25D366]/40 bg-[#25D366]/10 text-xs text-[#128C7E] hover:bg-[#25D366]/20">
                  <MessageCircle className="h-3.5 w-3.5" /> Notify via WhatsApp Web
                </button>
                {o.pin_attempts >= 5 && (
                  <button onClick={() => act(o, { action: "unlock" }, "PIN unlocked", "unlock")} className="btn-ghost px-3" aria-label="Unlock PIN">
                    <Unlock className="h-4 w-4" />
                  </button>
                )}
                <button onClick={() => remove(o)} disabled={busy === o.id + "del"} className="btn-danger px-3" aria-label="Delete order">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <iframe ref={frameRef} title="print-frame" className="pointer-events-none fixed -left-[9999px] top-0 h-[1px] w-[1px] opacity-0" />

      {toast && (
        <div className={`fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-lg ${toast.type === "ok" ? "bg-slate-900 text-white" : "bg-red-600 text-white"}`}>
          {toast.type === "ok" ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />} {toast.msg}
        </div>
      )}
    </main>
  );
}

function SettingsPanel({ api, flash }: { api: Api; flash: (t: "ok" | "err", m: string) => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<Settings>("/api/admin/settings")
      .then((d) => setS({ ...d, bw_rate: +d.bw_rate, color_rate: +d.color_rate, binding_rate: +d.binding_rate }))
      .catch((e) => flash("err", (e as Error).message));
  }, [api, flash]);

  if (!s) return <div className="card grid place-items-center p-10"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>;

  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: e.target.value === "" ? 0 : Number(e.target.value) });
  const txt = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!s) return;
    setSaving(true);
    try {
      await api("/api/admin/settings", { method: "PUT", body: s });
      flash("ok", "Settings saved — live for new orders");
    } catch (err) {
      flash("err", (err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="card max-w-xl space-y-4 p-5">
      <div>
        <label className="label" htmlFor="shop">Shop name</label>
        <input id="shop" className="input" value={s.shop_name} onChange={txt("shop_name")} maxLength={60} required />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="label" htmlFor="bw">B&amp;W ₹/page</label>
          <input id="bw" type="number" step="0.5" min={0} max={100} className="input" value={s.bw_rate} onChange={num("bw_rate")} required />
        </div>
        <div>
          <label className="label" htmlFor="col">Colour ₹/page</label>
          <input id="col" type="number" step="0.5" min={0} max={500} className="input" value={s.color_rate} onChange={num("color_rate")} required />
        </div>
        <div>
          <label className="label" htmlFor="bind">Spiral ₹/copy</label>
          <input id="bind" type="number" step="1" min={0} max={1000} className="input" value={s.binding_rate} onChange={num("binding_rate")} required />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="upi">UPI ID</label>
          <input id="upi" className="input" value={s.upi_id} onChange={txt("upi_id")} placeholder="name@okaxis" required />
        </div>
        <div>
          <label className="label" htmlFor="upin">UPI payee name</label>
          <input id="upin" className="input" value={s.upi_name} onChange={txt("upi_name")} maxLength={60} required />
        </div>
      </div>
      <p className="text-xs text-slate-500">Tip: use a dedicated business UPI/SIM — your personal number is never shown on the website.</p>
      <button disabled={saving} className="btn-primary w-full">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save settings
      </button>
    </form>
  );
}
