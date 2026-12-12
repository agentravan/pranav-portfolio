"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  AlertCircle,
  BadgeCheck,
  BellRing,
  CheckCircle2,
  Download,
  Loader2,
  LogOut,
  MessageCircle,
  PackageCheck,
  Printer,
  RefreshCw,
  Save,
  Settings as SettingsIcon,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { ADMIN_EMAIL, BUCKET, SITE_URL, getBrowserClient, shortCode, type Order, type OrderStatus, type Settings } from "@/lib/supabase";
import { inr } from "@/lib/pricing";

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
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m ago`;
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
  const [authReady, setAuthReady] = useState(false);
  const [denied, setDenied] = useState("");

  useEffect(() => {
    const enforce = async (s: Session | null) => {
      const email = s?.user?.email?.toLowerCase();
      if (s && (!ADMIN_EMAIL || email !== ADMIN_EMAIL)) {
        await sb.auth.signOut();
        setDenied(`${email ?? "This account"} is not authorised. Signed out.`);
        setSession(null);
      } else {
        setSession(s);
      }
      setAuthReady(true);
    };
    sb.auth.getSession().then(({ data }) => enforce(data.session));
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => {
      setTimeout(() => enforce(s), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [sb]);

  const signIn = () =>
    sb.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/admin`, queryParams: { prompt: "select_account" } },
    });

  if (!authReady)
    return <div className="grid min-h-dvh place-items-center"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>;

  if (!session)
    return (
      <main className="grid min-h-dvh place-items-center px-4">
        <div className="card w-full max-w-sm p-6 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl bg-emerald-600 text-white"><Printer className="h-6 w-6" /></div>
          <h1 className="text-lg font-extrabold">Print Desk Admin</h1>
          <p className="mt-1 text-sm text-slate-500">Restricted to the authorised owner account.</p>
          {denied && (
            <p className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-left text-sm text-red-700">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> {denied}
            </p>
          )}
          <button onClick={signIn} className="btn-ghost mt-5 w-full py-3">
            <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
            Sign in with Google
          </button>
        </div>
      </main>
    );

  return <Dashboard session={session} onSignOut={() => sb.auth.signOut()} />;
}

function Dashboard({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const sb = useMemo(() => getBrowserClient(), []);
  const [tab, setTab] = useState<"queue" | "done" | "settings">("queue");
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string>("");
  const [toast, setToast] = useState<{ type: "ok" | "err"; msg: string } | null>(null);
  const [printing, setPrinting] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const blobRef = useRef<string>("");
  const knownIds = useRef<Set<string>>(new Set());

  const flash = (type: "ok" | "err", msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 3500);
  };

  const load = useCallback(async () => {
    const { data, error } = await sb.from("orders").select("*").order("created_at", { ascending: false }).limit(300);
    if (error) flash("err", error.message);
    else {
      const list = (data as Order[]).map((o) => ({ ...o, amount: Number(o.amount) }));
      if (knownIds.current.size && list.some((o) => !knownIds.current.has(o.id))) beep();
      knownIds.current = new Set(list.map((o) => o.id));
      setOrders(list);
    }
    setLoading(false);
  }, [sb]);

  useEffect(() => {
    load();
    const ch = sb
      .channel("admin-orders")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () => load())
      .subscribe();
    const iv = setInterval(load, 60000);
    return () => {
      sb.removeChannel(ch);
      clearInterval(iv);
    };
  }, [sb, load]);

  useEffect(() => () => { if (blobRef.current) URL.revokeObjectURL(blobRef.current); }, []);

  const active = orders.filter((o) => o.status !== "completed");
  const done = orders.filter((o) => o.status === "completed");

  async function setStatus(o: Order, status: OrderStatus) {
    setBusy(o.id + status);
    const { error } = await sb.from("orders").update({ status }).eq("id", o.id);
    setBusy("");
    if (error) return flash("err", error.message);
    flash("ok", `#${shortCode(o.id)} → ${status}`);
    load();
  }

  async function complete(o: Order) {
    const pin = window.prompt(`Enter customer's 4-digit pickup PIN for #${shortCode(o.id)}`);
    if (!pin) return;
    setBusy(o.id + "completed");
    const res = await fetch("/api/admin/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ orderId: o.id, pin: pin.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) return flash("err", data.error || "PIN check failed");
    flash("ok", `#${shortCode(o.id)} handed over`);
    load();
  }

  async function togglePaid(o: Order) {
    const { error } = await sb.from("orders").update({ payment_verified: !o.payment_verified }).eq("id", o.id);
    if (error) return flash("err", error.message);
    load();
  }

  async function signedUrl(o: Order, download = false) {
    const { data, error } = await sb.storage
      .from(BUCKET)
      .createSignedUrl(o.file_path, 120, download ? { download: o.file_name } : undefined);
    if (error || !data) throw new Error(error?.message || "Could not sign URL");
    return data.signedUrl;
  }

  async function printNow(o: Order) {
    if (o.file_mime.includes("wordprocessingml")) {
      flash("err", "DOCX can't print in-browser. Downloading — open in Word/Docs and print.");
      return download(o);
    }
    setPrinting(true);
    try {
      const url = await signedUrl(o);
      const res = await fetch(url);
      if (!res.ok) throw new Error("File fetch failed");
      const blob = await res.blob();
      if (blobRef.current) URL.revokeObjectURL(blobRef.current);
      const typed = new Blob([blob], { type: o.file_mime });
      const objUrl = URL.createObjectURL(typed);
      blobRef.current = objUrl;
      const frame = frameRef.current!;
      frame.onload = () => {
        setTimeout(() => {
          try {
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
          } catch {
            window.open(objUrl, "_blank");
          }
          setPrinting(false);
        }, 400);
      };
      if (o.file_mime.startsWith("image/")) {
        frame.removeAttribute("src");
        frame.srcdoc = `<!doctype html><html><head><style>@page{margin:8mm}html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center}img{max-width:100%;max-height:100vh;object-fit:contain}</style></head><body><img src="${objUrl}" onload="document.title='ready'"></body></html>`;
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

  async function download(o: Order) {
    try {
      const url = await signedUrl(o, true);
      const a = document.createElement("a");
      a.href = url;
      a.rel = "noopener";
      a.click();
    } catch (e) {
      flash("err", (e as Error).message);
    }
  }

  async function remove(o: Order) {
    if (!window.confirm(`Permanently delete #${shortCode(o.id)} and its file?`)) return;
    setBusy(o.id + "del");
    await sb.storage.from(BUCKET).remove([o.file_path]);
    const { error } = await sb.from("orders").delete().eq("id", o.id);
    setBusy("");
    if (error) return flash("err", error.message);
    flash("ok", "Deleted");
    load();
  }

  function whatsapp(o: Order) {
    const site = SITE_URL || window.location.origin;
    const msg =
      o.status === "ready"
        ? `Hi ${o.customer_name}, your print order #${shortCode(o.id)} is READY for pickup at the society print desk. Please show your 4-digit PIN. Amount: ₹${o.amount}. Track: ${site}/track/${o.id}`
        : `Hi ${o.customer_name}, update on your print order #${shortCode(o.id)}: ${o.status.toUpperCase()}. Track live: ${site}/track/${o.id}`;
    window.open(`https://wa.me/91${o.phone}?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
  }

  const list = tab === "queue" ? active : done;

  return (
    <main className="mx-auto max-w-6xl px-4 pb-12 pt-5">
      <header className="mb-5 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2.5">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-600 text-white"><Printer className="h-5 w-5" /></div>
          <div>
            <h1 className="text-lg font-extrabold leading-tight">Print Desk</h1>
            <p className="text-xs text-slate-500">{session.user.email}</p>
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
        <SettingsPanel onSaved={(m) => flash("ok", m)} onError={(m) => flash("err", m)} />
      ) : loading ? (
        <div className="card grid place-items-center p-10"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>
      ) : list.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-500">{tab === "queue" ? "No active orders. New orders appear here instantly." : "No completed orders in the last 48 hours."}</div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.map((o) => (
            <article key={o.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-base font-extrabold">#{shortCode(o.id)}</span>
                    <span className={`chip ${STATUS_STYLE[o.status]}`}>{o.status}</span>
                  </div>
                  <p className="mt-0.5 text-sm font-semibold text-slate-800">{o.customer_name} · Flat {o.flat_no}</p>
                  <p className="text-xs text-slate-500">+91 {o.phone} · {ago(o.created_at)}</p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-extrabold tabular-nums">{inr(o.amount)}</p>
                  <button
                    onClick={() => togglePaid(o)}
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
                  <b>{o.pages}</b> pg × <b>{o.copies}</b> · <b className={o.color_mode === "color" ? "text-fuchsia-700" : ""}>{o.color_mode === "color" ? "COLOUR" : "B&W"}</b> ·{" "}
                  {o.sides === "double" ? "Double-sided" : "Single-sided"}
                  {o.binding && " · Spiral"}
                </p>
                {o.payment_ref && <p className="mt-0.5 text-slate-600">UTR: <span className="font-mono font-semibold">{o.payment_ref}</span></p>}
                {o.notes && <p className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-amber-900">📝 {o.notes}</p>}
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={() => printNow(o)} disabled={printing} className="btn-primary">
                  {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} Print
                </button>
                <button onClick={() => download(o)} className="btn-ghost"><Download className="h-4 w-4" /> Download</button>
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2">
                <button
                  onClick={() => setStatus(o, "printing")}
                  disabled={o.status === "printing" || busy === o.id + "printing"}
                  className={`btn border text-xs ${o.status === "printing" ? "border-sky-300 bg-sky-50 text-sky-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
                >
                  <Printer className="h-3.5 w-3.5" /> Printing
                </button>
                <button
                  onClick={() => setStatus(o, "ready")}
                  disabled={o.status === "ready" || busy === o.id + "ready"}
                  className={`btn border text-xs ${o.status === "ready" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
                >
                  <BellRing className="h-3.5 w-3.5" /> Ready
                </button>
                <button
                  onClick={() => complete(o)}
                  disabled={o.status === "completed" || busy === o.id + "completed"}
                  className={`btn border text-xs ${o.status === "completed" ? "border-slate-300 bg-slate-100 text-slate-600" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}
                >
                  <PackageCheck className="h-3.5 w-3.5" /> Completed
                </button>
              </div>

              <div className="mt-2 flex gap-2">
                <button onClick={() => whatsapp(o)} className="btn flex-1 border border-[#25D366]/40 bg-[#25D366]/10 text-xs text-[#128C7E] hover:bg-[#25D366]/20">
                  <MessageCircle className="h-3.5 w-3.5" /> Notify via WhatsApp Web
                </button>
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

function SettingsPanel({ onSaved, onError }: { onSaved: (m: string) => void; onError: (m: string) => void }) {
  const sb = useMemo(() => getBrowserClient(), []);
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    sb.from("settings").select("*").eq("id", 1).single().then(({ data, error }) => {
      if (error) onError(error.message);
      else setS(data as Settings);
    });
  }, [sb]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s) return <div className="card grid place-items-center p-10"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>;

  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: e.target.value === "" ? 0 : Number(e.target.value) });
  const txt = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: e.target.value });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!s) return;
    if (!/^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$/.test(s.upi_id.trim())) return onError("Invalid UPI ID (e.g. name@okaxis)");
    setSaving(true);
    const { error } = await sb
      .from("settings")
      .update({
        shop_name: s.shop_name.trim(),
        bw_rate: Number(s.bw_rate),
        color_rate: Number(s.color_rate),
        binding_rate: Number(s.binding_rate),
        upi_id: s.upi_id.trim(),
        upi_name: s.upi_name.trim(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", 1);
    setSaving(false);
    if (error) onError(error.message);
    else onSaved("Settings saved — live for new orders");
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
