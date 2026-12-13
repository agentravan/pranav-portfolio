#!/usr/bin/env node
// Generates ADMIN_FALLBACK_PASSWORD_HASH (scrypt). Password is read from a hidden prompt,
// never from argv (keeps it out of shell history). Usage: node scripts/hash-password.mjs
import { randomBytes, scryptSync } from "node:crypto";
import readline from "node:readline";

const BANNED = new Set(["admin123!@#", "admin123", "password", "password123", "admin@123", "12345678", "qwerty123"]);

function ask(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); };
    rl.question(q, (a) => { rl.close(); process.stdout.write("\n"); resolve(a); });
  });
}

const pw = await ask("New admin fallback password: ");
const again = await ask("Repeat password: ");
if (pw !== again) { console.error("Passwords do not match."); process.exit(1); }
const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
if (pw.length < 14 || classes < 3 || BANNED.has(pw.toLowerCase())) {
  console.error("Rejected: use 14+ chars with at least 3 of lower/upper/digit/symbol, not a common password.");
  process.exit(1);
}

const N = 32768, r = 8, p = 1;
const salt = randomBytes(16);
const hash = scryptSync(pw.normalize("NFKC"), salt, 64, { N, r, p, maxmem: 256 * N * r });
console.log(`\nADMIN_FALLBACK_PASSWORD_HASH=scrypt:${N}:${r}:${p}:${salt.toString("base64url")}:${hash.toString("base64url")}`);
