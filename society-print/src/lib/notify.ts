import { SITE_URL, shortCode } from "./supabase";

export type NotifyPayload = {
  id: string;
  flat_no: string;
  pages: number;
  copies: number;
  color_mode: "bw" | "color";
  sides: "single" | "double";
  binding: boolean;
  amount: number;
  payment_method: "pickup" | "online";
  payment_ref: string | null;
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Data-minimised alert: no name/phone/file sent to third parties (DPDP purpose limitation). */
export async function notifyAdmin(o: NotifyPayload) {
  const code = shortCode(o.id);
  const link = `${SITE_URL}/admin`;
  const lines = [
    `🖨️ New Print Order #${code}`,
    `Flat: ${o.flat_no}`,
    `Specs: ${o.pages} pg × ${o.copies} cop · ${o.color_mode === "color" ? "Color" : "B&W"} · ${
      o.sides === "double" ? "Double" : "Single"
    }-sided${o.binding ? " · Spiral" : ""}`,
    `Amount: ₹${Number(o.amount).toFixed(2)} · ${
      o.payment_method === "online" ? `Paid online (UTR ${o.payment_ref ?? "-"})` : "Pay on pickup"
    }`,
    `Order ID: ${o.id}`,
    `Dashboard: ${link}`,
  ];

  const tasks: Promise<unknown>[] = [];
  const signal = AbortSignal.timeout(5000);

  const tgToken = process.env.TELEGRAM_BOT_TOKEN;
  const tgChat = process.env.TELEGRAM_CHAT_ID;
  if (tgToken && tgChat) {
    tasks.push(
      fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: tgChat,
          text: `<b>${esc(lines[0])}</b>\n${lines.slice(1).map(esc).join("\n")}`,
          parse_mode: "HTML",
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [[{ text: "Open Dashboard", url: link }]] },
        }),
        signal,
      }).then((r) => {
        if (!r.ok) throw new Error(`Telegram ${r.status}`);
      })
    );
  }

  const cmbPhone = process.env.CALLMEBOT_PHONE;
  const cmbKey = process.env.CALLMEBOT_APIKEY;
  if (cmbPhone && cmbKey) {
    const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(cmbPhone)}&text=${encodeURIComponent(
      lines.join("\n")
    )}&apikey=${encodeURIComponent(cmbKey)}`;
    tasks.push(
      fetch(url, { signal }).then((r) => {
        if (!r.ok) throw new Error(`CallMeBot ${r.status}`);
      })
    );
  }

  const results = await Promise.allSettled(tasks);
  return {
    sent: results.filter((r) => r.status === "fulfilled").length,
    failed: results
      .filter((r): r is PromiseRejectedResult => r.status === "rejected")
      .map((r) => String(r.reason?.message || r.reason)),
  };
}
