import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const BUCKET = "print-files";
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const ADMIN_EMAIL = (process.env.NEXT_PUBLIC_ADMIN_EMAIL || "").trim().toLowerCase();
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL as string;
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string;

export const ALLOWED_TYPES: Record<string, { ext: string; label: string }> = {
  "application/pdf": { ext: "pdf", label: "PDF" },
  "image/jpeg": { ext: "jpg", label: "JPG" },
  "image/png": { ext: "png", label: "PNG" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: "docx", label: "DOCX" },
};

export type OrderStatus = "pending" | "printing" | "ready" | "completed";

export type Settings = {
  id: number;
  shop_name: string;
  bw_rate: number;
  color_rate: number;
  binding_rate: number;
  upi_id: string;
  upi_name: string;
  updated_at: string;
};

export type Order = {
  id: string;
  customer_name: string;
  flat_no: string;
  phone: string;
  file_path: string;
  file_name: string;
  file_mime: string;
  file_size: number;
  pages: number;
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
  created_at: string;
  updated_at: string;
  expires_at: string;
};

export const shortCode = (id: string) => id.replace(/-/g, "").slice(0, 6).toUpperCase();

let browserClient: SupabaseClient | null = null;

/** Browser client (anon key). Customer: INSERT-only via RLS. Admin: Google OAuth session. */
export function getBrowserClient(): SupabaseClient {
  if (!browserClient) {
    browserClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: "pkce",
        storageKey: "sp-auth",
      },
      realtime: { params: { eventsPerSecond: 5 } },
    });
  }
  return browserClient;
}

/** Server-only service-role client. Bypasses RLS — use ONLY inside API routes. */
export function getServiceClient(): SupabaseClient {
  if (typeof window !== "undefined") throw new Error("Service client is server-only");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!SUPABASE_URL || !key) throw new Error("Supabase server env missing");
  return createClient(SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
