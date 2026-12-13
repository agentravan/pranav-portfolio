import "server-only";
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError, hmac, secret } from "./security";

export const generatePin = () => crypto.randomInt(0, 10000).toString().padStart(4, "0");

export const hashPin = (orderId: string, pin: string) => hmac(secret("PIN_PEPPER"), `${orderId}:${pin}`).toString("hex");

/**
 * Atomic PIN verification in Postgres (row lock → concurrent guesses cannot
 * race past the 5-attempt lockout). Unknown, expired and wrong-PIN all map to
 * the same generic 401 so order IDs cannot be enumerated.
 */
export async function verifyOrderPin(sb: SupabaseClient, orderId: string, pin: string) {
  const { data, error } = await sb.rpc("check_order_pin", { p_id: orderId, p_hash: hashPin(orderId, pin) });
  if (error) throw new HttpError(503, "Service busy. Please try again shortly.");
  if (data === "locked")
    throw new HttpError(423, "Too many wrong PIN attempts. This order is locked — please contact the print desk.");
  if (data !== "ok") throw new HttpError(401, "Order ID or PIN is incorrect, or the order has been deleted.");
}
