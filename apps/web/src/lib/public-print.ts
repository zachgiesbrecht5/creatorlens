import { supabaseAdmin } from "@/lib/supabase";
import { printCoverage } from "@/lib/coverage";
import { allRows } from "@/lib/rows";
import { ownNames } from "@/lib/own-names";
import { isGuess } from "@creatorlens/engine";

// Data for the public, shareable version of a print: brands, months, counts.
// No contacts, no evidence links, no drafts. That's the paid layer.
export async function publicPrint(platform: string, handle: string) {
  const admin = supabaseAdmin();
  const { data: c } = await admin.from("creators").select("id,platform,external_id,handle,display_name,avatar_url,followers,category,bio,last_scanned_at").eq("platform", platform).ilike("handle", handle).maybeSingle();
  if (!c || !c.last_scanned_at) return null;
  // This page is public and names a creator's partners. PUBLIC_DISCLOSED_ONLY=on lists only what the evidence supports:
  // no bare links or hashtags (Low), and no guessed names ("(?)"). Off, it lists what it always has. The change is
  // large (about four in ten lines go), so it is a decision, not a side effect of a deploy.
  const strict = /^(?:1|on|true|yes)$/i.test(process.env.PUBLIC_DISCLOSED_ONLY || "");
  let wallQ = admin.from("brand_wall_mv").select("brand_id,brand,category,deals,first_seen,last_seen,repeat_partner").eq("creator_id", c.id).eq("is_junk", false).eq("is_self_brand", false).eq("is_mass_sponsor", false);
  if (strict) wallQ = wallQ.neq("best_label", "Low");
  const { data: wall } = await wallQ.order("last_seen", { ascending: false });
  const [months, read] = await Promise.all([
    allRows<{ brand_id: string; published_at: string }>((a, b) => { let q = admin.from("partnerships").select("brand_id,published_at").eq("creator_id", c.id).neq("status", "rejected"); if (strict) q = q.neq("confidence_label", "Low"); return q.not("published_at", "is", null).order("id").range(a, b); }),
    printCoverage(c),
  ]);
  const monthsBy = new Map<string, Set<string>>();
  for (const m of months) { (monthsBy.get(m.brand_id) || monthsBy.set(m.brand_id, new Set()).get(m.brand_id)!).add(String(m.published_at).slice(0, 7)); }
  const all = await ownNames(admin, c.id, wall || []), named = all.filter((w) => !strict || !isGuess(w.brand));
  const guessed = strict ? all.filter((w) => isGuess(w.brand)).reduce((n, w) => n + (Number(w.deals) || 1), 0) : 0;      // left out of the list, so the page has to say they are there
  const brands = named.map((w) => ({ id: w.brand_id, name: w.brand, category: w.category, deals: Number(w.deals) || 1, first: w.first_seen, last: w.last_seen, repeat: !!w.repeat_partner, months: [...(monthsBy.get(w.brand_id) || [])].sort() }));
  const deals = brands.reduce((s, b) => s + b.deals, 0);
  return { creator: c, brands, deals, repeats: brands.filter((b) => b.repeat).length, read, unclear: read.unnamed + guessed };
}

export const fmtK = (n: number | null | undefined) => (!n ? "" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
export const monthLabel = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "");
