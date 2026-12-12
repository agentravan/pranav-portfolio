import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Society Print Desk — Upload, Print, Pickup",
  description: "Upload documents from your flat, pay on pickup or via UPI, collect prints at the society print desk. DPDP Act compliant, files auto-deleted in 48 hours.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
