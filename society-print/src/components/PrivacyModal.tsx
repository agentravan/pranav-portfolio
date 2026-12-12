"use client";

import { ShieldCheck, X } from "lucide-react";
import { useEffect } from "react";

export default function PrivacyModal({
  open,
  onClose,
  shopName,
}: {
  open: boolean;
  onClose: () => void;
  shopName: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="dpdp-title"
        className="card max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-b-none p-5 sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            <h2 id="dpdp-title" className="text-base font-bold">Privacy Notice (DPDP Act, 2023)</h2>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 text-[13.5px] leading-relaxed text-slate-700">
          <section>
            <h3 className="font-semibold text-slate-900">1. Data Fiduciary</h3>
            <p>
              <b>{shopName}</b>, operated within your residential society, is the Data Fiduciary under the Digital Personal Data
              Protection Act, 2023. Contact the print desk in person or via the admin WhatsApp shown at pickup for any grievance.
            </p>
          </section>
          <section>
            <h3 className="font-semibold text-slate-900">2. Data we collect</h3>
            <p>Your name, flat number, mobile number, the uploaded document, print preferences and (optional) UPI reference number.</p>
          </section>
          <section>
            <h3 className="font-semibold text-slate-900">3. Purpose limitation</h3>
            <p>
              Used <b>only</b> to print your document, calculate the price, notify you when it&apos;s ready and verify pickup. Never
              sold, shared for marketing, or used to train any AI. Admin alerts contain only order ID, flat no. and print specs.
            </p>
          </section>
          <section>
            <h3 className="font-semibold text-slate-900">4. Security</h3>
            <p>
              Files are stored in a private, encrypted (AES-256 at rest, TLS in transit) storage bucket. Only the single verified
              admin account can open them via short-lived signed links. Your order is protected by a 4-digit pickup PIN.
            </p>
          </section>
          <section>
            <h3 className="font-semibold text-slate-900">5. Retention — 48 hours</h3>
            <p>Your file and all order details are permanently and automatically deleted within 48 hours of placing the order.</p>
          </section>
          <section>
            <h3 className="font-semibold text-slate-900">6. Your rights</h3>
            <p>
              <b>Right to Erasure:</b> use &quot;Delete My File &amp; Data Now&quot; on your tracking page anytime. <b>Right to
              withdraw consent:</b> deleting your data withdraws consent instantly. <b>Right to grievance redressal:</b> contact the
              print desk; you may also approach the Data Protection Board of India.
            </p>
          </section>
        </div>

        <button onClick={onClose} className="btn-primary mt-5 w-full">I understand</button>
      </div>
    </div>
  );
}
