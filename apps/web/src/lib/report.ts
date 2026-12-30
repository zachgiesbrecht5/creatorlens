import { unstable_cache } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase";
import { allRows } from "@/lib/rows";

// "Most active sponsors by vertical": for a calendar month, the brands with the
// most disclosed creator deals, per creator category, plus new entrants and
// the busiest verticals. Computed live from the index.
async function buildReport(month: string) {   // "2026-08"
  const admin = supabaseAdmin();
  const start = `${month}-01`; const d = new Date(start + "T00:00:00Z"); const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  const prevStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const base = (from: string, to: string) => allRows((a, b) => admin.from("partnerships").select("brand_id,creator_id,published_at,brands!inner(name,category,is_junk,is_self_brand,is_mass_sponsor),creators!inner(category,handle,display_name,platform)").gte("published_at", from).lt("published_at", to).neq("status", "rejected").order("id").range(a, b), 50_000, 1000, true);
  const real = (r: any) => r.brands && !r.brands.is_junk && !r.brands.is_self_brand && !r.brands.is_mass_sponsor;
  const [rows, prevRows] = await Promise.all([base(start, end), base(prevStart, start)]);
  const ok = rows.filter(real);
  const byVertical = new Map<string, Map<string, { brand: string; brand_id: string; deals: number; creators: Set<string> }>>();
  const brandTotals = new Map<string, { brand: string; brand_id: string; category: string | null; deals: number; creators: Set<string> }>();
  for (const r of ok as any[]) {
    const v = r.creators?.category || "Other";
    const m = byVertical.get(v) || byVertical.set(v, new Map()).get(v)!;
    const e = m.get(r.brand_id) || m.set(r.brand_id, { brand: r.brands.name, brand_id: r.brand_id, deals: 0, creators: new Set() }).get(r.brand_id)!;
    e.deals++; e.creators.add(r.creator_id);
    const t = brandTotals.get(r.brand_id) || brandTotals.set(r.brand_id, { brand: r.brands.name, brand_id: r.brand_id, category: r.brands.category, deals: 0, creators: new Set() }).get(r.brand_id)!;
    t.deals++; t.creators.add(r.creator_id);
  }
  // new entrants: brands with deals this month and none before
  const ids = [...brandTotals.keys()];
  // first_seen on the brand wall answers this in one small read per chunk; the raw rows ran past the API's ceiling
  const seenBefore = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) for (const w of await allRows<{ brand_id: string }>((a, b) => admin.from("brand_wall_mv").select("brand_id").in("brand_id", ids.slice(i, i + 100)).lt("first_seen", start).order("creator_id").order("brand_id").range(a, b))) seenBefore.add(w.brand_id);
  const newcomers = [...brandTotals.values()].filter((b) => !seenBefore.has(b.brand_id)).sort((a, b) => b.deals - a.deals).slice(0, 12);
  const verticals = [...byVertical.entries()].map(([v, m]) => ({ vertical: v, deals: [...m.values()].reduce((s, x) => s + x.deals, 0), top: [...m.values()].sort((a, b) => b.creators.size - a.creators.size || b.deals - a.deals).slice(0, 5).map((x) => ({ ...x, creators: x.creators.size })) })).sort((a, b) => b.deals - a.deals);
  const top = [...brandTotals.values()].sort((a, b) => b.creators.size - a.creators.size || b.deals - a.deals).slice(0, 15).map((x) => ({ ...x, creators: x.creators.size }));
  const prevDeals = prevRows.filter(real).length;      // the same kind of row in both months, or the change means nothing
  const label = d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  return { month, label, deals: ok.length, prevDeals, brands: brandTotals.size, creators: new Set(ok.map((r: any) => r.creator_id)).size, top, verticals, newcomers: newcomers.map((x) => ({ ...x, creators: x.creators.size })) };
}
/** Kept for an hour: the page is public, and each build reads a month and the one before it in full. */
export const monthlyReport = unstable_cache(buildReport, ["monthly-report-v2"], { revalidate: 3600 });
/** null when the index could not be read: say so, rather than print a month without deals. */
export const reportOrNull = (month: string) => monthlyReport(month).catch((e: unknown) => { console.error("monthly report", (e as Error)?.message); return null; });
export function lastFullMonth() { const n = new Date(); const d = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth() - 1, 1)); return d.toISOString().slice(0, 7); }
