import "server-only";
import { SITE_URL, shortCode } from "@/lib/supabase";

export type NotifyPayload = {
  id: string;
  flat_no: string;
  pages: number;
  pages_verified?: boolean;
  copies: number;
  color_mode: "bw" | "color";
  sides: "single" | "double";
  binding: boolean;
  amount: number;
  payment_method: "pickup" | "online";
  payment_ref: string | null;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Data-minimised alert: no name, phone or file goes to Telegram/CallMeBot (DPDP purpose limitation). */
export async function notifyAdmin(o: NotifyPayload) {
  const link = `${SITE_URL}/admin`;
  const lines = [
    `New Print Order #${shortCode(o.id)}`,
    `Flat: ${o.flat_no}`,
    `Specs: ${o.pages} pg${o.pages_verified === false ? " (self-declared)" : ""} x ${o.copies} · ${
      o.color_mode === "color" ? "Colour" : "B&W"
    } · ${o.sides === "double" ? "Double" : "Single"}-sided${o.binding ? " · Spiral" : ""}`,
    `Amount: Rs ${Number(o.amount).toFixed(2)} · ${o.payment_method === "online" ? `UPI (UTR ${o.payment_ref ?? "-"})` : "Pay on pickup"}`,
    `Dashboard: ${link}`,
  ];

  const tasks: Promise<void>[] = [];
  const signal = AbortSignal.timeout(5000);

  const tgToken = process.env.TELEGRAM_BOT_TOKEN;
  const tgChat = process.env.TELEGRAM_CHAT_ID;
  if (tgToken && /^\d+:[A-Za-z0-9_-]{30,}$/.test(tgToken) && tgChat && /^-?\d{1,20}$/.test(tgChat)) {
    tasks.push(
      fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: tgChat,
          text: `<b>${esc(lines[0])}</b>\n${lines.slice(1).map(esc).join("\n")}`,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
        signal,
        redirect: "error",
      }).then((r) => {
        if (!r.ok) throw new Error(`Telegram ${r.status}`);
      })
    );
  }

  const cmbPhone = process.env.CALLMEBOT_PHONE;
  const cmbKey = process.env.CALLMEBOT_APIKEY;
  if (cmbPhone && /^\d{10,15}$/.test(cmbPhone) && cmbKey) {
    const url = new URL("https://api.callmebot.com/whatsapp.php");
    url.searchParams.set("phone", cmbPhone);
    url.searchParams.set("text", lines.join("\n"));
    url.searchParams.set("apikey", cmbKey);
    tasks.push(
      fetch(url, { signal, redirect: "error" }).then((r) => {
        if (!r.ok) throw new Error(`CallMeBot ${r.status}`);
      })
    );
  }

  const results = await Promise.allSettled(tasks);
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => String(r.reason?.message || r.reason));
  if (failed.length) console.error("[notify]", failed.join("; "));
  return { sent: results.length - failed.length, failed: failed.length };
}
