import { NextResponse, type NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { crmUser } from "@/lib/crm";

// POST { id, action: "done" | "dismiss" | "snooze" }
// done: handled (it comes back in a week if it's still true). dismiss: never again for this one. snooze: three days of quiet.
export async function POST(req: NextRequest) {
  const me = await crmUser(); if (!me) return NextResponse.json({ error: "Not for this account" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const sb = supabaseAdmin(); const now = new Date().toISOString();
  const { data: n } = await sb.from("crm_nudges").select("id,user_id").eq("id", String(b.id || "")).eq("org_id", me.orgId).maybeSingle();
  if (!n || (!me.admin && n.user_id !== me.id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const patch = b.action === "snooze" ? { snoozed_until: new Date(Date.now() + 3 * 864e5).toISOString() } : b.action === "dismiss" ? { status: "dismissed", resolved_at: now } : { status: "done", resolved_at: now };
  await sb.from("crm_nudges").update({ ...patch, updated_at: now }).eq("id", n.id);
  return NextResponse.json({ ok: true });
}
