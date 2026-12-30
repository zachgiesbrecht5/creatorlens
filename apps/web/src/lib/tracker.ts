import { supabaseAdmin } from "@/lib/supabase";
import { brandKey, siteDomain, statusFrom, type TrackerRow, type TrackerStatus } from "@/lib/tracker-status";

export type { TrackerStatus } from "@/lib/tracker-status";

/**
 * Whose synced sheet to read. Your own if you linked one; otherwise the one a teammate linked, so everybody in
 * the organisation sees the same pitch history. A teammate who never linked a sheet used to be told that every
 * brand was "not contacted". Roster creators sit in the same organisation and must never see it.
 */
async function trackerOwner(userId: string): Promise<string> {
  const admin = supabaseAdmin();
  const { data: me } = await admin.from("profiles").select("id,org_id,role,tracker_sheet_id").eq("id", userId).maybeSingle();
  if (!me || me.tracker_sheet_id || !me.org_id || me.role === "creator") return userId;
  const { data: mates } = await admin.from("profiles").select("id").eq("org_id", me.org_id).not("tracker_sheet_id", "is", null).order("tracker_synced_at", { ascending: false, nullsFirst: false }).limit(1);
  return mates?.[0]?.id || userId;
}

/** Tracker status for a set of brands. Keys are brand ids. */
export async function trackerStatuses(userId: string, brands: { id: string; name: string; website?: string | null }[]): Promise<Record<string, TrackerStatus>> {
  const out: Record<string, TrackerStatus> = {};
  if (!brands.length) return out;
  const admin = supabaseAdmin(), owner = await trackerOwner(userId);
  const keys = [...new Set(brands.map((b) => brandKey(b.name)).filter(Boolean))], domains = [...new Set(brands.map((b) => siteDomain(b.website)).filter(Boolean))] as string[];
  // One request returns at most 1,000 rows and a well-worked brand has dozens, so ask for a few brands at a time.
  // "*" and not a list of names: last_touch comes with the CRM branch, and naming a column that is not there fails the whole request.
  const read = async (col: "brand_key" | "domain", vals: string[]) => (await Promise.all(Array.from({ length: Math.ceil(vals.length / 40) }, (_, i) =>
    admin.from("tracker_rows").select("*").eq("user_id", owner).in(col, vals.slice(i * 40, i * 40 + 40)).order("date_sent", { ascending: false, nullsFirst: true })))).flatMap((r) => (r.data || []) as TrackerRow[]);
  const rows = [...(await read("brand_key", keys)), ...(await read("domain", domains))];
  for (const b of brands) {
    const k = brandKey(b.name), d = siteDomain(b.website);
    out[b.id] = statusFrom(rows.filter((r) => r.brand_key === k || (d && r.domain === d)));
  }
  return out;
}
