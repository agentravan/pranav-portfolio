"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  PackageCheck,
  Printer,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { getBrowserClient, type OrderStatus } from "@/lib/supabase";
import { inr } from "@/lib/pricing";

type TrackOrder = {
  id: string;
  code: string;
  status: OrderStatus;
  flatNo: string;
  fileName: string;
  pages: number;
  copies: number;
  colorMode: "bw" | "color";
  sides: "single" | "double";
  binding: boolean;
  amount: number;
  paymentMethod: "pickup" | "online";
  paymentVerified: boolean;
  createdAt: string;
  expiresAt: string;
};

const STEPS: { key: OrderStatus; label: string; icon: typeof Clock }[] = [
  { key: "pending", label: "Pending", icon: Clock },
  { key: "printing", label: "Printing", icon: Printer },
  { key: "ready", label: "Ready for Pickup", icon: BellRing },
  { key: "completed", label: "Collected", icon: PackageCheck },
];

function useChime() {
  const ctxRef = useRef<AudioContext | null>(null);
  useEffect(() => {
    const unlock = () => {
      if (!ctxRef.current) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AC) ctxRef.current = new AC();
      }
      ctxRef.current?.resume();
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);
  return useCallback(() => {
    try {
      const ctx = ctxRef.current;
      if (ctx) {
        const t = ctx.currentTime;
        [880, 1174.66, 1567.98].forEach((f, i) => {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = "sine";
          o.frequency.value = f;
          g.gain.setValueAtTime(0.0001, t + i * 0.16);
          g.gain.exponentialRampToValueAtTime(0.25, t + i * 0.16 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.16 + 0.5);
          o.connect(g).connect(ctx.destination);
          o.start(t + i * 0.16);
          o.stop(t + i * 0.16 + 0.55);
        });
      }
      navigator.vibrate?.([120, 60, 120]);
    } catch {}
  }, []);
}

function timeLeft(iso: string, now: number) {
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return "any moment";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${m}m`;
}

export default function TrackPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const sb = useMemo(() => getBrowserClient(), []);
  const chime = useChime();
  const pinKey = `sp_pin_${orderId}`;

  const [pin, setPin] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [order, setOrder] = useState<TrackOrder | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [isNew, setIsNew] = useState(false);
  const [live, setLive] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [readyFlash, setReadyFlash] = useState(false);

  const [delOpen, setDelOpen] = useState(false);
  const [delPin, setDelPin] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [delError, setDelError] = useState("");
  const [erased, setErased] = useState(false);

  const statusRef = useRef<OrderStatus | null>(null);

  const fetchOrder = useCallback(
    async (p: string, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetch("/api/track", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId, pin: p }),
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 401 || res.status === 423) {
            try { localStorage.removeItem(pinKey); } catch {}
            setPin("");
          }
          throw new Error(data.error || "Could not load order");
        }
        setError("");
        setPin(p);
        try { localStorage.setItem(pinKey, p); } catch {}
        if (statusRef.current && statusRef.current !== "ready" && data.status === "ready") {
          chime();
          setReadyFlash(true);
        }
        statusRef.current = data.status;
        setOrder(data);
      } catch (e) {
        if (!silent) setError((e as Error).message);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [orderId, pinKey, chime]
  );

  useEffect(() => {
    let stored = "";
    try {
      stored = localStorage.getItem(pinKey) || "";
      if (sessionStorage.getItem(`sp_new_${orderId}`)) {
        setIsNew(true);
        sessionStorage.removeItem(`sp_new_${orderId}`);
      }
    } catch {}
    if (/^\d{4}$/.test(stored)) fetchOrder(stored);
    else setLoading(false);
  }, [orderId, pinKey, fetchOrder]);

  // Supabase Realtime: DB trigger broadcasts on topic order:<id>. Public broadcasts can be
  // spoofed by any anon client, so a message is ONLY a hint to refetch the authoritative
  // status from /api/track (PIN-protected). Debounced to stop broadcast-flood abuse.
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!pin || !order) return;
    const ch = sb
      .channel(`order:${orderId}`, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "status" }, () => {
        if (refetchTimer.current) return;
        refetchTimer.current = setTimeout(() => {
          refetchTimer.current = null;
          fetchOrder(pin, true);
        }, 1500);
      })
      .subscribe((s) => setLive(s === "SUBSCRIBED"));
    return () => {
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
      refetchTimer.current = null;
      sb.removeChannel(ch);
    };
  }, [sb, orderId, pin, order?.id, fetchOrder]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fallback poll (if websocket drops / tab sleeps) + countdown ticker
  useEffect(() => {
    if (!pin) return;
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") fetchOrder(pin, true);
    }, 45000);
    const tick = setInterval(() => setNow(Date.now()), 30000);
    const onVis = () => document.visibilityState === "visible" && fetchOrder(pin, true);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [pin, fetchOrder]);

  async function erase() {
    if (!/^\d{4}$/.test(delPin)) return setDelError("Enter your 4-digit PIN");
    setDeleting(true);
    setDelError("");
    try {
      const res = await fetch("/api/track", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, pin: delPin }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Deletion failed");
      try { localStorage.removeItem(pinKey); } catch {}
      setErased(true);
      setOrder(null);
      setPin("");
      setDelOpen(false);
    } catch (e) {
      setDelError((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  const stepIdx = order ? STEPS.findIndex((s) => s.key === order.status) : -1;

  return (
    <main className="mx-auto max-w-lg px-4 pb-10 pt-6">
      <header className="mb-5 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-emerald-600 text-white"><Printer className="h-[18px] w-[18px]" /></span>
          <span className="text-[15px] font-extrabold">Order Tracker</span>
        </Link>
        {order && (
          <span className={`chip ${live ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
            {live ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />} {live ? "Live" : "Reconnecting"}
          </span>
        )}
      </header>

      {erased ? (
        <div className="card p-6 text-center">
          <ShieldCheck className="mx-auto mb-3 h-10 w-10 text-emerald-600" />
          <h1 className="text-lg font-bold">Your data has been erased</h1>
          <p className="mt-2 text-sm text-slate-600">
            Your file and all order details were permanently deleted from our servers under your DPDP Act Right to Erasure.
          </p>
          <Link href="/" className="btn-primary mt-5 w-full">Place a new order</Link>
        </div>
      ) : loading ? (
        <div className="card grid place-items-center p-10"><Loader2 className="h-6 w-6 animate-spin text-emerald-600" /></div>
      ) : !order ? (
        <form
          className="card p-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (/^\d{4}$/.test(pinInput)) fetchOrder(pinInput);
          }}
        >
          <KeyRound className="mb-3 h-8 w-8 text-emerald-600" />
          <h1 className="text-lg font-bold">Enter your 4-digit Pickup PIN</h1>
          <p className="mt-1 text-sm text-slate-600">For your privacy, order details are visible only with the PIN shown when you placed the order.</p>
          <input
            autoFocus
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={4}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value.replace(/\D/g, "").slice(0, 4))}
            className="input mt-4 text-center text-2xl font-bold tracking-[0.6em]"
            placeholder="••••"
          />
          {error && <p className="mt-2 flex items-center gap-1.5 text-sm text-red-600"><AlertCircle className="h-4 w-4" /> {error}</p>}
          <button disabled={pinInput.length !== 4} className="btn-primary mt-4 w-full">View order</button>
        </form>
      ) : (
        <div className="space-y-4">
          {isNew && (
            <div className="card border-emerald-200 bg-emerald-50 p-4">
              <div className="flex items-center gap-2 text-emerald-800">
                <CheckCircle2 className="h-5 w-5" />
                <p className="font-bold">Order placed! Bookmark this page.</p>
              </div>
              <p className="mt-1 text-[13px] text-emerald-900/80">Status updates here automatically — no refresh needed. Keep this tab open to hear a chime when ready.</p>
            </div>
          )}

          {readyFlash && order.status === "ready" && (
            <div className="card animate-pulse border-emerald-300 bg-emerald-600 p-4 text-white">
              <p className="flex items-center gap-2 text-base font-bold"><BellRing className="h-5 w-5" /> Your prints are ready for pickup!</p>
              <p className="mt-1 text-sm text-emerald-50">Show PIN <b>{pin}</b> at the print desk.</p>
            </div>
          )}

          <section className="card p-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500">Order</p>
                <p className="text-xl font-extrabold tracking-tight">#{order.code}</p>
                <p className="text-xs text-slate-500">Flat {order.flatNo}</p>
              </div>
              <div className="text-right">
                <p className="text-xs font-medium text-slate-500">Pickup PIN</p>
                <p className="rounded-lg bg-slate-900 px-3 py-1 text-xl font-extrabold tracking-[0.3em] text-white">{pin}</p>
              </div>
            </div>

            <ol className="mt-6 space-y-0">
              {STEPS.map((s, i) => {
                const done = i < stepIdx;
                const current = i === stepIdx;
                const Icon = s.icon;
                return (
                  <li key={s.key} className="relative flex gap-3 pb-5 last:pb-0">
                    {i < STEPS.length - 1 && (
                      <span className={`absolute left-[17px] top-9 h-[calc(100%-28px)] w-0.5 ${i < stepIdx ? "bg-emerald-500" : "bg-slate-200"}`} />
                    )}
                    <span
                      className={`relative z-10 grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 ${
                        done ? "border-emerald-500 bg-emerald-500 text-white" : current ? "border-emerald-600 bg-white text-emerald-700" : "border-slate-200 bg-white text-slate-400"
                      }`}
                    >
                      {done ? <CheckCircle2 className="h-[18px] w-[18px]" /> : <Icon className="h-4 w-4" />}
                      {current && order.status !== "completed" && <span className="absolute inset-0 animate-ping rounded-full border-2 border-emerald-400 opacity-40" />}
                    </span>
                    <div className="pt-1.5">
                      <p className={`text-sm font-bold ${current ? "text-emerald-800" : done ? "text-slate-800" : "text-slate-400"}`}>{s.label}</p>
                      {current && (
                        <p className="text-xs text-slate-500">
                          {s.key === "pending" && "Received — waiting in print queue"}
                          {s.key === "printing" && "Your document is on the printer"}
                          {s.key === "ready" && `Collect from the print desk · Show PIN ${pin}`}
                          {s.key === "completed" && "Handed over. Thank you!"}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>

          <section className="card p-5 text-sm">
            <h2 className="mb-3 font-bold">Details</h2>
            <dl className="space-y-2">
              <div className="flex justify-between gap-4"><dt className="text-slate-500">File</dt><dd className="truncate font-medium">{order.fileName}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Specs</dt><dd className="font-medium">{order.pages} pg × {order.copies} · {order.colorMode === "color" ? "Colour" : "B&W"} · {order.sides === "double" ? "Double" : "Single"}{order.binding ? " · Spiral" : ""}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Amount</dt><dd className="font-bold">{inr(order.amount)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Payment</dt><dd className="font-medium">{order.paymentMethod === "online" ? (order.paymentVerified ? "Paid · Verified" : "Paid online · Verifying") : "Pay on pickup"}</dd></div>
            </dl>
          </section>

          <section className="card p-5">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div className="flex-1">
                <p className="text-sm font-bold">Your data, your control</p>
                <p className="mt-0.5 text-xs text-slate-600">Auto-deletes in <b>{timeLeft(order.expiresAt, now)}</b>. You can erase it right now under the DPDP Act.</p>
              </div>
            </div>
            {!delOpen ? (
              <button onClick={() => { setDelOpen(true); setDelPin(""); setDelError(""); }} className="btn-danger mt-4 w-full">
                <Trash2 className="h-4 w-4" /> Delete My File &amp; Data Now
              </button>
            ) : (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50/60 p-3">
                <p className="text-[13px] font-semibold text-red-800">This permanently deletes your file and order. It cannot be undone{order.status !== "completed" ? " and your order will be cancelled" : ""}.</p>
                <input
                  autoFocus
                  inputMode="numeric"
                  maxLength={4}
                  value={delPin}
                  onChange={(e) => setDelPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="Confirm 4-digit PIN"
                  className="input mt-3 text-center font-bold tracking-[0.4em]"
                />
                {delError && <p className="mt-2 text-xs text-red-700">{delError}</p>}
                <div className="mt-3 flex gap-2">
                  <button onClick={() => setDelOpen(false)} className="btn-ghost flex-1">Cancel</button>
                  <button onClick={erase} disabled={deleting || delPin.length !== 4} className="btn flex-1 bg-red-600 text-white hover:bg-red-700">
                    {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Erase now
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
