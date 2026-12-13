import "server-only";
import { hmac, safeEqual, secret } from "./security";

const TTL_SECONDS = 2 * 60 * 60; // matches Supabase signed-upload token validity

/** Binds an upload path to its declared MIME + expiry so /api/orders only accepts server-issued paths. */
export function issueTicket(path: string, mime: string) {
  const exp = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  return `${exp}.${hmac(secret("PIN_PEPPER"), `upload|${path}|${mime}|${exp}`).toString("base64url")}`;
}

export function verifyTicket(ticket: string, path: string, mime: string) {
  const [expStr, sig] = ticket.split(".");
  const exp = Number(expStr);
  if (!Number.isInteger(exp) || exp < Math.floor(Date.now() / 1000) || !sig) return false;
  return safeEqual(sig, hmac(secret("PIN_PEPPER"), `upload|${path}|${mime}|${exp}`).toString("base64url"));
}
