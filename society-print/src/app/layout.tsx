import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";

export const metadata: Metadata = {
  title: "Society Print Desk — Upload, Print, Pickup",
  description:
    "Upload documents from your flat, pay on pickup or via UPI, collect prints at the society print desk. DPDP Act compliant, files auto-deleted in 48 hours.",
  referrer: "no-referrer",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading headers makes every page dynamic so Next.js can apply the per-request CSP nonce.
  await headers();
  return (
    <html lang="en-IN">
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
