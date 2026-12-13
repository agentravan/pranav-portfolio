"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import {
  AlertCircle,
  BookOpen,
  Check,
  Copy,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Minus,
  Plus,
  Printer,
  ShieldCheck,
  Smartphone,
  Trash2,
  UploadCloud,
  Wallet,
} from "lucide-react";
import PrivacyModal from "@/components/PrivacyModal";
import { ALLOWED_TYPES, BUCKET, MAX_FILE_BYTES, MIME, getBrowserClient, isAllowedMime, type AllowedMime, type Settings } from "@/lib/supabase";
import { DEFAULT_RATES, calcPrice, inr, sheetsNeeded } from "@/lib/pricing";

const EXT_TO_MIME: Record<string, AllowedMime> = {
  pdf: MIME.pdf,
  jpg: MIME.jpg,
  jpeg: MIME.jpg,
  png: MIME.png,
  docx: MIME.docx,
};

const FALLBACK: Settings = {
  shop_name: "Society Print Desk",
  ...DEFAULT_RATES,
  upi_id: "",
  upi_name: "Society Print Desk",
};

function fmtSize(b: number) {
  return b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`;
}

export default function HomePage() {
  const router = useRouter();
  const sb = useMemo(() => getBrowserClient(), []);
  const inputRef = useRef<HTMLInputElement>(null);

  const [settings, setSettings] = useState<Settings>(FALLBACK);
  const [file, setFile] = useState<File | null>(null);
  const [mime, setMime] = useState<AllowedMime | "">("");
  const [pages, setPages] = useState(1);
  const [pagesAuto, setPagesAuto] = useState(false);
  const [counting, setCounting] = useState(false);
  const [drag, setDrag] = useState(false);

  const [name, setName] = useState("");
  const [flatNo, setFlatNo] = useState("");
  const [phone, setPhone] = useState("");
  const [colorMode, setColorMode] = useState<"bw" | "color">("bw");
  const [sides, setSides] = useState<"single" | "double">("single");
  const [copies, setCopies] = useState(1);
  const [binding, setBinding] = useState(false);
  const [notes, setNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"pickup" | "online">("pickup");
  const [paymentRef, setPaymentRef] = useState("");
  const [consent, setConsent] = useState(false);
  const [honeypot, setHoneypot] = useState("");

  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    sb.from("settings")
      .select("shop_name, bw_rate, color_rate, binding_rate, upi_id, upi_name")
      .eq("id", 1)
      .maybeSingle()
      .then(({ data }) => data && setSettings({ ...data, bw_rate: +data.bw_rate, color_rate: +data.color_rate, binding_rate: +data.binding_rate }));
  }, [sb]);

  const price = useMemo(
    () => calcPrice(settings, { pages: pages || 0, copies, colorMode, binding }),
    [settings, pages, copies, colorMode, binding]
  );

  const upiLink = useMemo(() => {
    if (!settings.upi_id || price.total <= 0) return "";
    const p = new URLSearchParams({
      pa: settings.upi_id,
      pn: settings.upi_name,
      am: price.total.toFixed(2),
      cu: "INR",
      tn: `Print order Flat ${flatNo || "-"}`,
    });
    return `upi://pay?${p.toString()}`;
  }, [settings, price.total, flatNo]);

  useEffect(() => {
    if (paymentMethod !== "online" || !upiLink) return setQr("");
    QRCode.toDataURL(upiLink, { margin: 1, width: 220, color: { dark: "#0f172a", light: "#ffffff" } })
      .then(setQr)
      .catch(() => setQr(""));
  }, [paymentMethod, upiLink]);

  const handleFile = useCallback(async (f: File | undefined | null) => {
    setError("");
    if (!f) return;
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    const m: AllowedMime | "" = isAllowedMime(f.type) ? f.type : EXT_TO_MIME[ext] || "";
    if (!m) return setError("Only PDF, JPG, PNG or DOCX files are allowed.");
    if (f.size > MAX_FILE_BYTES) return setError("File is larger than 25 MB.");
    if (f.size === 0) return setError("This file is empty.");

    setFile(f);
    setMime(m);
    setPagesAuto(false);

    if (m === "application/pdf") {
      setCounting(true);
      try {
        const { PDFDocument } = await import("pdf-lib");
        const doc = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true, updateMetadata: false });
        setPages(doc.getPageCount());
        setPagesAuto(true);
      } catch {
        setPages(1);
        setError("Couldn't read page count (protected PDF?). Please enter pages manually.");
      } finally {
        setCounting(false);
      }
    } else if (m.startsWith("image/")) {
      setPages(1);
      setPagesAuto(true);
    } else {
      setPages(1);
    }
  }, []);

  const clearFile = () => {
    setFile(null);
    setMime("");
    setPages(1);
    setPagesAuto(false);
    if (inputRef.current) inputRef.current.value = "";
  };

  const phoneOk = /^[6-9]\d{9}$/.test(phone);
  const refOk = paymentMethod === "pickup" || /^[A-Za-z0-9]{6,30}$/.test(paymentRef.trim());
  const canSubmit =
    !!file && !counting && name.trim().length >= 2 && flatNo.trim().length > 0 && phoneOk && pages >= 1 && copies >= 1 && refOk && consent && !submitting;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !file) return;
    setSubmitting(true);
    setError("");
    try {
      if (!mime) throw new Error("Unsupported file type.");
      setStep("Securing upload…");
      const urlRes = await fetch("/api/upload-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mime, size: file.size }),
      });
      const up = await urlRes.json().catch(() => ({}));
      if (!urlRes.ok) throw new Error(up.error || "Could not start upload.");

      setStep("Uploading…");
      const filePath: string = up.path;
      const { error: upErr } = await sb.storage.from(BUCKET).uploadToSignedUrl(filePath, up.token, file, {
        contentType: mime,
        upsert: false,
      });
      if (upErr) throw new Error("Upload failed. Check your connection and try again.");

      setStep("Placing order…");
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          flatNo: flatNo.trim(),
          phone,
          filePath,
          ticket: up.ticket,
          fileName: file.name,
          fileMime: mime,
          pages,
          colorMode,
          sides,
          copies,
          binding,
          notes: notes.trim(),
          paymentMethod,
          paymentRef: paymentRef.trim(),
          consent,
          website: honeypot,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not place order.");

      try {
        localStorage.setItem(`sp_pin_${data.orderId}`, data.pin);
        sessionStorage.setItem(`sp_new_${data.orderId}`, "1");
      } catch {}
      router.push(`/track/${data.orderId}`);
    } catch (err) {
      setError((err as Error).message);
      setSubmitting(false);
      setStep("");
    }
  }

  const FileIcon = mime && mime.startsWith("image/") ? ImageIcon : FileText;

  return (
    <main className="mx-auto max-w-5xl px-4 pb-28 pt-5 sm:pt-8 lg:pb-10">
      <header className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-emerald-600 text-white">
            <Printer className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold leading-tight tracking-tight">{settings.shop_name}</h1>
            <p className="text-xs font-medium text-slate-500">Upload from your flat · Pick up downstairs</p>
          </div>
        </div>
        <span className="chip hidden border border-emerald-200 bg-emerald-50 text-emerald-700 sm:inline-flex">
          <ShieldCheck className="h-3.5 w-3.5" /> DPDP Compliant
        </span>
      </header>

      <form onSubmit={submit} className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          {/* Upload */}
          <section className="card p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-bold text-slate-900">1. Upload your file</h2>
            {!file ? (
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDrag(false);
                  handleFile(e.dataTransfer.files?.[0]);
                }}
                className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-10 text-center transition ${
                  drag ? "border-emerald-500 bg-emerald-50" : "border-slate-300 bg-slate-50 hover:border-emerald-400 hover:bg-emerald-50/40"
                }`}
              >
                <UploadCloud className="mb-2 h-9 w-9 text-emerald-600" />
                <span className="text-[15px] font-semibold text-slate-800">Tap to choose or drag & drop</span>
                <span className="mt-1 text-xs text-slate-500">PDF, JPG, PNG, DOCX · up to 25 MB</span>
                <input
                  ref={inputRef}
                  type="file"
                  className="sr-only"
                  accept=".pdf,.jpg,.jpeg,.png,.docx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(e) => handleFile(e.target.files?.[0])}
                />
              </label>
            ) : (
              <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-white text-emerald-700 ring-1 ring-slate-200">
                  <FileIcon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{file.name}</p>
                  <p className="text-xs text-slate-500">
                    {fmtSize(file.size)} · {mime ? ALLOWED_TYPES[mime].label : ""}
                    {counting ? " · counting pages…" : pagesAuto ? ` · ${pages} page${pages > 1 ? "s" : ""} detected` : ""}
                  </p>
                </div>
                <button type="button" onClick={clearFile} className="rounded-lg p-2 text-slate-500 hover:bg-white hover:text-red-600" aria-label="Remove file">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}

            {file && !pagesAuto && !counting && (
              <div className="mt-3">
                <label className="label" htmlFor="pages">Number of pages in document</label>
                <input
                  id="pages"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={2000}
                  value={pages || ""}
                  onChange={(e) => setPages(Math.max(0, Math.min(2000, parseInt(e.target.value) || 0)))}
                  className="input max-w-[160px]"
                />
                <p className="mt-1 text-xs text-slate-500">DOCX page count can&apos;t be auto-detected. Final count is verified at the desk.</p>
              </div>
            )}
          </section>

          {/* Options */}
          <section className="card space-y-4 p-4 sm:p-5">
            <h2 className="text-sm font-bold text-slate-900">2. Print options</h2>
            <div>
              <span className="label">Colour</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setColorMode("bw")} className={`seg ${colorMode === "bw" ? "seg-on" : "seg-off"}`}>
                  B&amp;W · {inr(settings.bw_rate)}/pg
                </button>
                <button type="button" onClick={() => setColorMode("color")} className={`seg ${colorMode === "color" ? "seg-on" : "seg-off"}`}>
                  Colour · {inr(settings.color_rate)}/pg
                </button>
              </div>
            </div>
            <div>
              <span className="label">Sides</span>
              <div className="flex gap-2">
                <button type="button" onClick={() => setSides("single")} className={`seg ${sides === "single" ? "seg-on" : "seg-off"}`}>Single-sided</button>
                <button type="button" onClick={() => setSides("double")} className={`seg ${sides === "double" ? "seg-on" : "seg-off"}`}>Double-sided</button>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <span className="label">Copies</span>
                <div className="flex items-center rounded-xl border border-slate-300">
                  <button type="button" onClick={() => setCopies((c) => Math.max(1, c - 1))} className="p-2.5 text-slate-600 hover:text-emerald-700" aria-label="Decrease copies">
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="w-10 text-center text-[15px] font-bold tabular-nums">{copies}</span>
                  <button type="button" onClick={() => setCopies((c) => Math.min(100, c + 1))} className="p-2.5 text-slate-600 hover:text-emerald-700" aria-label="Increase copies">
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <label className="flex flex-1 cursor-pointer items-center gap-3 rounded-xl border border-slate-300 px-3.5 py-2.5 hover:border-slate-400">
                <input type="checkbox" checked={binding} onChange={(e) => setBinding(e.target.checked)} className="h-4 w-4 accent-emerald-600" />
                <BookOpen className="h-4 w-4 text-slate-500" />
                <span className="text-sm font-semibold text-slate-700">Spiral binding</span>
                <span className="ml-auto text-xs font-semibold text-slate-500">+{inr(settings.binding_rate)}/copy</span>
              </label>
            </div>
            <div>
              <label className="label" htmlFor="notes">Note for print desk (optional)</label>
              <input id="notes" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Print pages 1–5 only, staple top-left" className="input" />
            </div>
          </section>

          {/* Contact */}
          <section className="card space-y-4 p-4 sm:p-5">
            <h2 className="text-sm font-bold text-slate-900">3. Your details</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="name">Name</label>
                <input id="name" autoComplete="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Riya Sharma" className="input" />
              </div>
              <div>
                <label className="label" htmlFor="flat">Flat / Tower</label>
                <input id="flat" maxLength={20} value={flatNo} onChange={(e) => setFlatNo(e.target.value.toUpperCase())} placeholder="B-1204" className="input uppercase" />
              </div>
            </div>
            <div>
              <label className="label" htmlFor="phone">WhatsApp number</label>
              <div className="flex">
                <span className="inline-flex items-center rounded-l-xl border border-r-0 border-slate-300 bg-slate-50 px-3 text-sm font-semibold text-slate-600">+91</span>
                <input
                  id="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, "").slice(0, 10))}
                  placeholder="98XXXXXXXX"
                  className="input rounded-l-none"
                />
              </div>
              {phone.length === 10 && !phoneOk && <p className="mt-1 text-xs text-red-600">Enter a valid Indian mobile number.</p>}
            </div>
            <input tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} className="hidden" aria-hidden="true" name="website" />
          </section>

          {/* Payment */}
          <section className="card space-y-4 p-4 sm:p-5">
            <h2 className="text-sm font-bold text-slate-900">4. Payment</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => setPaymentMethod("pickup")} className={`seg flex items-center gap-2 text-left ${paymentMethod === "pickup" ? "seg-on" : "seg-off"}`}>
                <Wallet className="h-4 w-4" /> Pay on Pickup (Cash/UPI)
              </button>
              <button
                type="button"
                disabled={!settings.upi_id}
                onClick={() => setPaymentMethod("online")}
                className={`seg flex items-center gap-2 text-left disabled:opacity-50 ${paymentMethod === "online" ? "seg-on" : "seg-off"}`}
              >
                <Smartphone className="h-4 w-4" /> Pay Online Now (UPI)
              </button>
            </div>

            {paymentMethod === "online" && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                {price.total > 0 ? (
                  <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                    {qr ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={qr} alt="UPI QR code" className="h-44 w-44 rounded-lg border border-slate-200 bg-white p-1.5" />
                    ) : (
                      <div className="grid h-44 w-44 place-items-center rounded-lg border border-slate-200 bg-white">
                        <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
                      </div>
                    )}
                    <div className="w-full flex-1 space-y-3">
                      <div>
                        <p className="text-xs font-medium text-slate-500">Pay exactly</p>
                        <p className="text-2xl font-extrabold text-slate-900">{inr(price.total)}</p>
                      </div>
                      <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                        <span className="truncate text-sm font-semibold">{settings.upi_id}</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(settings.upi_id);
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1500);
                          }}
                          className="ml-auto text-slate-500 hover:text-emerald-700"
                          aria-label="Copy UPI ID"
                        >
                          {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                        </button>
                      </div>
                      <a href={upiLink} className="btn-ghost w-full sm:hidden">Open UPI app</a>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">Upload a file to see the payable amount.</p>
                )}
                <div className="mt-4">
                  <label className="label" htmlFor="utr">UPI UTR / Reference No.</label>
                  <input
                    id="utr"
                    value={paymentRef}
                    maxLength={30}
                    onChange={(e) => setPaymentRef(e.target.value.replace(/[^A-Za-z0-9]/g, ""))}
                    placeholder="12-digit UTR from your UPI app"
                    className="input"
                  />
                  <p className="mt-1 text-xs text-slate-500">Admin verifies the UTR before handing over prints.</p>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Summary */}
        <aside className="lg:sticky lg:top-6 lg:self-start">
          <div className="card p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-bold text-slate-900">Order summary</h2>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Pages × Copies</dt><dd className="font-semibold tabular-nums">{pages || 0} × {copies}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">{colorMode === "color" ? "Colour" : "B&W"} @ {inr(price.perPage)}/pg</dt><dd className="font-semibold tabular-nums">{inr(price.printCost)}</dd></div>
              {binding && <div className="flex justify-between"><dt className="text-slate-500">Spiral binding</dt><dd className="font-semibold tabular-nums">{inr(price.bindingCost)}</dd></div>}
              <div className="flex justify-between"><dt className="text-slate-500">Sheets used</dt><dd className="font-semibold tabular-nums">{sheetsNeeded(pages || 0, sides, copies)}</dd></div>
            </dl>
            <div className="my-3 border-t border-dashed border-slate-200" />
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-semibold text-slate-700">Total</span>
              <span className="text-2xl font-extrabold tabular-nums text-slate-900">{inr(price.total)}</span>
            </div>

            <label className="mt-4 flex cursor-pointer gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600" />
              <span className="text-[12.5px] leading-relaxed text-slate-700">
                I consent to the temporary processing of my file &amp; contact details strictly for printing. All data is encrypted and
                auto-deleted within 48 hours under the Digital Personal Data Protection (DPDP) Act.{" "}
                <button type="button" onClick={(e) => { e.preventDefault(); setPrivacyOpen(true); }} className="font-semibold text-emerald-700 underline underline-offset-2">
                  Privacy Notice
                </button>
              </span>
            </label>

            {error && (
              <div className="mt-3 flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
              </div>
            )}

            <button type="submit" disabled={!canSubmit} className="btn-primary mt-4 hidden w-full py-3 text-[15px] lg:flex">
              {submitting ? <><Loader2 className="h-4 w-4 animate-spin" /> {step}</> : <><Printer className="h-4 w-4" /> Place Print Order</>}
            </button>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-[11.5px] text-slate-500">
              <Lock className="h-3 w-3" /> Private encrypted storage · Auto-deleted in 48 hrs
            </p>
          </div>
        </aside>

        {/* Mobile sticky CTA */}
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 p-3 backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-5xl items-center gap-3">
            <div>
              <p className="text-[11px] font-medium text-slate-500">Total</p>
              <p className="text-lg font-extrabold tabular-nums">{inr(price.total)}</p>
            </div>
            <button type="submit" disabled={!canSubmit} className="btn-primary flex-1 py-3 text-[15px]">
              {submitting ? <><Loader2 className="h-4 w-4 animate-spin" /> {step}</> : consent ? "Place Print Order" : "Tick consent to continue"}
            </button>
          </div>
        </div>
      </form>

      <PrivacyModal open={privacyOpen} onClose={() => setPrivacyOpen(false)} shopName={settings.shop_name} />
    </main>
  );
}
