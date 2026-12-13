import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Client-safe module: no secrets, no service-role access. */

export const BUCKET = "print-files";
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");

export const MIME = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  png: "image/png",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

export type AllowedMime = (typeof MIME)[keyof typeof MIME];

export const ALLOWED_TYPES: Record<AllowedMime, { ext: "pdf" | "jpg" | "png" | "docx"; label: string }> = {
  [MIME.pdf]: { ext: "pdf", label: "PDF" },
  [MIME.jpg]: { ext: "jpg", label: "JPG" },
  [MIME.png]: { ext: "png", label: "PNG" },
  [MIME.docx]: { ext: "docx", label: "DOCX" },
};

export const isAllowedMime = (m: string): m is AllowedMime => Object.prototype.hasOwnProperty.call(ALLOWED_TYPES, m);

export type OrderStatus = "pending" | "printing" | "ready" | "completed";

export type Settings = {
  shop_name: string;
  bw_rate: number;
  color_rate: number;
  binding_rate: number;
  upi_id: string;
  upi_name: string;
};

export type AdminOrder = {
  id: string;
  customer_name: string;
  flat_no: string;
  phone: string;
  file_name: string;
  file_mime: AllowedMime;
  file_size: number;
  pages: number;
  pages_verified: boolean;
  color_mode: "bw" | "color";
  sides: "single" | "double";
  copies: number;
  binding: boolean;
  notes: string | null;
  amount: number;
  payment_method: "pickup" | "online";
  payment_ref: string | null;
  payment_verified: boolean;
  status: OrderStatus;
  pin_attempts: number;
  created_at: string;
  expires_at: string;
};

export const shortCode = (id: string) => id.replace(/-/g, "").slice(0, 6).toUpperCase();

let browserClient: SupabaseClient | null = null;

/**
 * Browser client (anon key). Under the hardened schema it can ONLY:
 *  - read public shop settings, - upload via a server-minted signed upload token,
 *  - subscribe to public status broadcasts, - run Google OAuth for the admin.
 */
export function getBrowserClient(): SupabaseClient {
  if (!browserClient) {
    browserClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL as string,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
      {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce", storageKey: "sp-auth" },
        realtime: { params: { eventsPerSecond: 2 } },
      }
    );
  }
  return browserClient;
}
