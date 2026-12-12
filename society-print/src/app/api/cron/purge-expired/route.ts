import { NextResponse } from "next/server";
import { getServiceClient } from "@/lib/supabase";
import { isCronAuthorized, processPurgeQueue, purgeOrphanUploads } from "@/lib/server-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * 48-hour hard purge (DPDP storage limitation).
 * Called by Vercel Cron (GET, daily on Hobby) and Supabase pg_cron + pg_net (POST, hourly).
 */
async function run(req: Request) {
  if (!isCronAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sb = getServiceClient();
  try {
    const { data: deleted, error } = await sb
      .from("orders")
      .delete()
      .lt("expires_at", new Date().toISOString())
      .select("id");
    if (error) throw new Error(`Row purge failed: ${error.message}`);

    let files = 0;
    for (let i = 0; i < 10; i++) {
      const n = await processPurgeQueue(sb);
      files += n;
      if (n < 500) break;
    }
    const orphans = await purgeOrphanUploads(sb);

    return NextResponse.json({
      ok: true,
      rowsDeleted: deleted?.length ?? 0,
      filesDeleted: files,
      orphanUploadsDeleted: orphans,
      at: new Date().toISOString(),
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

export const GET = run;
export const POST = run;
