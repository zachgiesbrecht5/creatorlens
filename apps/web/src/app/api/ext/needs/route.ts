import { NextResponse, type NextRequest } from "next/server";
import { profileFromKey } from "@/lib/api-key";
import { supabaseAdmin } from "@/lib/supabase";
import { keyIsInsider } from "@/lib/ext";

// Sponsorprint Chrome extension: what needs this teammate, for the badge on the icon and the list in the popup.
//   GET -> { ok, team, count, urgent, items: [{ title, detail, severity, url }], more }
// House team only (the same rule as Scout mode); anyone else gets team: false and an empty list.
// Auth: Authorization: Bearer sp_… (the user's Sponsorprint key). Read-only.
const APP = "https://sponsorprint.com";

export async function GET(req: NextRequest) {
  const profile = await profileFromKey(req);
  if (!profile) return NextResponse.json({ ok: false, error: "Missing or invalid Sponsorprint key" }, { status: 401 });
  if (!(await keyIsInsider(profile.id))) return NextResponse.json({ ok: true, team: false, count: 0, urgent: false, items: [], more: 0 });
  const sb = supabaseAdmin();
  const { data: org } = await sb.from("orgs").select("id,crm").eq("is_house", true).limit(1).maybeSingle();
  if (!org?.crm || !Object.keys(org.crm).length) return NextResponse.json({ ok: true, team: false, count: 0, urgent: false, items: [], more: 0 });
  const { data } = await sb.from("crm_nudges").select("kind,title,detail,severity,project_id,roster_creator_id,snoozed_until").eq("org_id", org.id).eq("user_id", profile.id).eq("status", "open").order("severity", { ascending: false }).order("created_at", { ascending: false }).limit(100);
  const live = (data || []).filter((n) => !n.snoozed_until || new Date(n.snoozed_until).getTime() < Date.now());
  const items = live.slice(0, 8).map((n) => ({ title: n.title, detail: n.detail, severity: n.severity, url: n.kind === "approve" ? `${APP}/crm#from-inbox` : n.project_id ? `${APP}/crm?deal=${n.project_id}` : n.roster_creator_id ? `${APP}/crm/creators/${n.roster_creator_id}` : `${APP}/crm` }));
  return NextResponse.json({ ok: true, team: true, count: live.length, urgent: live.some((n) => n.severity >= 3), items, more: Math.max(0, live.length - items.length) });
}
