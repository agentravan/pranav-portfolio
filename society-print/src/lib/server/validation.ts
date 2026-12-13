import "server-only";
import { z } from "zod";
import { MAX_FILE_BYTES, MIME } from "@/lib/supabase";

const strip = (s: string) =>
  s.normalize("NFKC").replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿<>]/g, "").trim();

export const mimeSchema = z.enum([MIME.pdf, MIME.jpg, MIME.png, MIME.docx], {
  errorMap: () => ({ message: "Only PDF, JPG, PNG or DOCX files are allowed" }),
});

export const uuidSchema = z.string().uuid("Invalid order ID");
export const pinSchema = z.string().regex(/^\d{4}$/, "PIN must be 4 digits");

export const UploadUrlSchema = z
  .object({
    mime: mimeSchema,
    size: z.number().int().min(1, "File is empty").max(MAX_FILE_BYTES, "File is larger than 25 MB"),
  })
  .strict();

export const OrderSchema = z
  .object({
    name: z
      .string()
      .max(120)
      .transform(strip)
      .pipe(z.string().regex(/^[\p{L}\p{M}][\p{L}\p{M} .'-]{1,59}$/u, "Enter a valid name (letters only)")),
    flatNo: z
      .string()
      .max(40)
      .transform((s) => strip(s).toUpperCase())
      .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9 /-]{0,19}$/, "Enter a valid flat number (e.g. B-1204)")),
    phone: z
      .string()
      .max(20)
      .transform((s) => s.replace(/\D/g, "").slice(-10))
      .pipe(z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit Indian mobile number")),
    filePath: z.string().regex(/^uploads\/[0-9a-f-]{36}\.(pdf|jpg|png|docx)$/, "Invalid file reference"),
    ticket: z.string().regex(/^\d{10}\.[A-Za-z0-9_-]{43}$/, "Upload expired. Please re-upload."),
    fileName: z.string().min(1).max(255),
    fileMime: mimeSchema,
    pages: z.number().int().min(1, "Pages must be at least 1").max(2000, "Max 2000 pages"),
    colorMode: z.enum(["bw", "color"]),
    sides: z.enum(["single", "double"]),
    copies: z.number().int().min(1, "Copies must be 1–100").max(100, "Copies must be 1–100"),
    binding: z.boolean(),
    notes: z.string().max(600).optional().default("").transform((s) => strip(s).slice(0, 300)),
    paymentMethod: z.enum(["pickup", "online"]),
    paymentRef: z.string().max(40).optional().default("").transform((s) => s.replace(/\s/g, "")),
    consent: z.literal(true, { errorMap: () => ({ message: "DPDP consent is required" }) }),
    website: z.string().max(0, "Rejected").optional().default(""),
  })
  .strict()
  .superRefine((o, ctx) => {
    if (o.paymentMethod === "online" && !/^[A-Za-z0-9]{6,30}$/.test(o.paymentRef))
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid UPI UTR / reference number" });
    if (o.pages * o.copies > 5000) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Order too large (max 5000 printed pages)" });
  });

export const TrackSchema = z.object({ orderId: uuidSchema, pin: pinSchema }).strict();

export const LoginSchema = z
  .object({ email: z.string().email().max(254), password: z.string().min(1).max(256) })
  .strict();

export const AdminActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status"), id: uuidSchema, status: z.enum(["pending", "printing", "ready"]) }).strict(),
  z.object({ action: z.literal("complete"), id: uuidSchema, pin: pinSchema }).strict(),
  z.object({ action: z.literal("toggle_paid"), id: uuidSchema }).strict(),
  z.object({ action: z.literal("unlock"), id: uuidSchema }).strict(),
  z.object({ action: z.literal("delete"), id: uuidSchema }).strict(),
  z.object({ action: z.literal("file_url"), id: uuidSchema, download: z.boolean() }).strict(),
]);

export const SettingsSchema = z
  .object({
    shop_name: z.string().transform(strip).pipe(z.string().min(2).max(60)),
    bw_rate: z.number().finite().min(0).max(100),
    color_rate: z.number().finite().min(0).max(500),
    binding_rate: z.number().finite().min(0).max(1000),
    upi_id: z.string().trim().regex(/^[A-Za-z0-9._-]{2,256}@[A-Za-z]{2,64}$/, "Invalid UPI ID (e.g. name@okaxis)"),
    upi_name: z.string().transform(strip).pipe(z.string().min(2).max(60)),
  })
  .strict();
