import { getServiceClient } from "@/lib/server/supabase-admin";
import { assertSameOrigin, json, parse, readJson, route } from "@/lib/server/security";
import { requireAdmin } from "@/lib/server/admin-auth";
import { SettingsSchema } from "@/lib/server/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const COLS = "shop_name, bw_rate, color_rate, binding_rate, upi_id, upi_name";

export const GET = route(async (req) => {
  await requireAdmin(req);
  const { data, error } = await getServiceClient().from("settings").select(COLS).eq("id", 1).single();
  if (error) throw new Error(error.message);
  return json(data);
});

export const PUT = route(async (req) => {
  assertSameOrigin(req);
  await requireAdmin(req);
  const s = parse(SettingsSchema, await readJson(req, 2048));
  const { error } = await getServiceClient()
    .from("settings")
    .update({ ...s, updated_at: new Date().toISOString() })
    .eq("id", 1);
  if (error) throw new Error(error.message);
  return json({ ok: true });
});
