// Classification: creator vertical, brand category, self-brand detection.
//
// Uses a small Claude model when ANTHROPIC_API_KEY is set; falls back to the
// engine's keyword matcher (creators only) when it is not. Everything here is
// idempotent and cheap: one call per creator scan, one batched call per ~25
// unclassified brands, and an idle-time backfill so old rows get filled in.

import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { recordSpend, optionalBudgetOpen, noteModelError, noteAnyModelError, cleanForModel } from "./spend";
import { CATEGORIES, isNotABrand, isOwnName, matchCategory, nameKey, type Category } from "@creatorlens/engine";
import { dbFeatures } from "./scanrecord";

const MODEL = process.env.ANTHROPIC_CLASSIFY_MODEL || "claude-haiku-4-5";
const client = process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY !== "PASTE_ME"
  ? new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }) : null;
const log = (...a: unknown[]) => console.log(new Date().toISOString(), "[classify]", ...a);

const CATS = CATEGORIES.filter((c) => c !== "Other");
const norm = (s: string | null | undefined): Category => {
  const t = String(s || "").trim();
  return (CATEGORIES as readonly string[]).includes(t) ? (t as Category) : matchCategory(t);
};

async function ask(sb: SupabaseClient, system: string, user: string): Promise<any | null | undefined> {
  if (!client) return null;
  try {
    const msg = await client.messages.create({ model: MODEL, max_tokens: 3000, temperature: 0, system: cleanForModel(system), messages: [{ role: "user", content: cleanForModel(user) }] });
    recordSpend(sb, "classify", MODEL, (msg as any).usage).catch(() => {});
    const text = msg.content.map((c: any) => (c.type === "text" ? c.text : "")).join("");
    const m = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    // Undefined: it answered, but not usably. Null: it did not answer. Only the second is worth asking again.
    if (!m) return undefined;
    try { return JSON.parse(m[0]); } catch { log("model answer was not valid JSON (backing off 10 min)"); noteAnyModelError(); return undefined; }      // cut off, most likely: asking again at once gives the same answer
  } catch (e: any) {
    if (!noteModelError(e)) { noteAnyModelError(); log("model call failed:", String(e?.message || "").slice(0, 200), "(backing off 10 min)"); }
    return null;
  }
}

// ── Creator vertical ───────────────────────────────────────────
// Input: name, handle, bio, the titles of their sponsored content (what the
// scan saw). Output: one vertical from the fixed list, plus any brand names the
// bio says the creator OWNS (merch line, company, agency) so those get flagged.
export async function classifyCreator(sb: SupabaseClient, creatorId: string, force = false) {
  const { data: c } = await sb.from("creators").select("id,display_name,handle,bio,category,classified_at,platform").eq("id", creatorId).single();
  if (!c) return;
  if (c.classified_at && !force) return;
  const { data: titles } = await sb.from("partnerships").select("content_title,brand_id").eq("creator_id", creatorId).order("published_at", { ascending: false }).limit(20);
  const sample = [...new Set((titles || []).map((t) => t.content_title).filter(Boolean))].slice(0, 15);

  let category: Category = matchCategory(c.bio || "");
  let ownBrands: string[] = [];
  const out = await ask(sb,
    `You classify social media creators for a sponsorship database. Reply with JSON only: {"category": <one of ${JSON.stringify(CATS)}>, "own_brands": [<names of brands, product lines, companies or agencies this creator OWNS or FOUNDED, taken only from the bio; [] if none>]}. Pick the single vertical a brand marketer would file this creator under. "Lifestyle" only when nothing more specific fits.`,
    `Platform: ${c.platform}\nName: ${c.display_name || ""}\nHandle: @${c.handle}\nBio: ${(c.bio || "").slice(0, 800)}\nRecent sponsored content titles:\n${sample.map((t) => "- " + String(t).slice(0, 120)).join("\n") || "(none)"}`,
  );
  if (out && typeof out === "object") {
    category = norm(out.category);
    ownBrands = Array.isArray(out.own_brands) ? out.own_brands.map(String).filter(Boolean) : [];
    await sb.from("creators").update({ category, classified_at: new Date().toISOString() }).eq("id", creatorId);
  } else if (c.classified_at && c.category) {
    // No answer (out of credit, over budget, outage). A keyword guess from the bio must not replace a lane the
    // model or a person already set: that is how a skincare creator ended up in "Other" with a barista's leads.
    category = c.category as Category;
  } else {
    // Never filed: use the guess for now, and leave it unfiled so the backfill asks again when the model is back.
    await sb.from("creators").update({ category, classified_at: client && out === null ? null : new Date().toISOString() }).eq("id", creatorId);
  }

  // Self-brands: anything the bio says they own, plus any brand that is simply the creator's name or handle
  // (MrBeast -> Feastables is caught by the model; "Andy Yen" -> "andyyen shop" is caught here).
  const keys = new Set(ownBrands.map(nameKey)), isTheirs = (name: string) => keys.has(nameKey(name)) || isOwnName(name, [c.handle, c.display_name]);
  const { data: theirBrands } = await sb.from("brand_wall_mv").select("brand_id,brand").eq("creator_id", creatorId);
  const own = (theirBrands || []).filter((b) => isTheirs(b.brand)).map((b) => b.brand_id as string);
  const filed = await fileOwnBrands(sb, creatorId, own), back = out && typeof out === "object" ? await returnOwnBrands(sb, creatorId, isTheirs) : 0;
  log(`@${c.handle}: ${category}${filed.alone + filed.shared + filed.shown + back ? `; own brands: ${filed.alone} marked, ${filed.shared} taken off this print only, ${filed.shown} shown again, ${back} put back on this print` : ""}`);
}

/**
 * A brand is its owner's own, and a sponsor to everybody else it pays. The mark on the brand hides it on every print, so it is only for
 * a brand nobody else has a deal with. When others do, the owner's posts come off the owner's print and the brand stays. A brand that was
 * marked before it started paying other creators is shown again once the new reader finds an open deal with one of them.
 */
export async function fileOwnBrands(sb: SupabaseClient, creatorId: string, own: string[]): Promise<{ alone: number; shared: number; shown: number }> {
  const alone: string[] = [], shared: string[] = [];
  for (const id of own) {
    const { count, error } = await sb.from("brand_wall_mv").select("brand_id", { count: "exact", head: true }).eq("brand_id", id).neq("creator_id", creatorId).neq("best_label", "Low");
    if (error) continue;                                                                  // not known: leave the mark as it is
    (count ? shared : alone).push(id);
  }
  if (alone.length) await sb.from("brands").update({ is_self_brand: true }).in("id", alone);
  if (!(await dbFeatures(sb)).relationship) return { alone: alone.length, shared: 0, shown: 0 };
  if (shared.length) await sb.from("partnerships").update({ status: "rejected", status_reason: "own-brand" }).eq("creator_id", creatorId).in("brand_id", shared).eq("status", "auto");
  const { data: marked } = await sb.from("brand_wall_mv").select("brand_id").eq("creator_id", creatorId).eq("is_self_brand", true).eq("best_label", "High"), theirs = (marked || []).map((b) => b.brand_id as string).filter((id) => !own.includes(id));
  const { data: paid } = theirs.length ? await sb.from("partnerships").select("brand_id").eq("creator_id", creatorId).in("brand_id", theirs).eq("status", "auto").eq("detector", "v2").eq("confidence_label", "High").limit(500) : { data: [] };      // the old reader matched parts of words, so its reading does not count here
  const shown: string[] = [];                                                             // only when somebody besides this creator has a deal with it: the owner's own scan must not clear the mark when the model did not answer
  for (const id of new Set((paid || []).map((r) => r.brand_id as string))) { const { count } = await sb.from("brand_wall_mv").select("brand_id", { count: "exact", head: true }).eq("brand_id", id).neq("creator_id", creatorId).neq("best_label", "Low"); if (count) shown.push(id); }
  if (shown.length) await sb.from("brands").update({ is_self_brand: false }).in("id", shown);
  return { alone: alone.length, shared: shared.length, shown: shown.length };
}

/** The model can take a sponsor for the creator's own brand once. When it answers again and no longer says so, the posts that were taken off this creator's print come back. */
export async function returnOwnBrands(sb: SupabaseClient, creatorId: string, isTheirs: (name: string) => boolean): Promise<number> {
  if (!(await dbFeatures(sb)).relationship) return 0;
  const { data: off } = await sb.from("partnerships").select("brand_id").eq("creator_id", creatorId).eq("status", "rejected").eq("status_reason", "own-brand").limit(1000), ids = [...new Set((off || []).map((r) => r.brand_id as string))];
  const { data: names } = ids.length ? await sb.from("brands").select("id,name").in("id", ids) : { data: [] }, back = (names || []).filter((b) => !isTheirs(b.name)).map((b) => b.id as string);
  if (back.length) await sb.from("partnerships").update({ status: "auto", status_reason: null }).eq("creator_id", creatorId).in("brand_id", back).eq("status", "rejected").eq("status_reason", "own-brand");
  return back.length;
}

// ── Brand category ─────────────────────────────────────────────
// Batched. The model sees the brand's OWN site title + meta description (and
// its domain), never the creator's caption: a caption about dumplings does
// not make Airbnb a food brand. Each answer carries a confidence; low
// confidence leaves the category empty ("Uncategorized") rather than wrong.
// Locked brands (manual override) are never touched.
const MIN_CONFIDENCE = 0.6;
export async function classifyBrands(sb: SupabaseClient, ids?: string[], limit = 25) {
  const cols = "id,name,key,domain,website,site_title,site_description,site_status,site_checked_at";
  let q = sb.from("brands").select(cols).is("classified_at", null).eq("is_junk", false).eq("category_locked", false).order("deal_count", { ascending: false }).limit(limit);
  if (ids?.length) q = sb.from("brands").select(cols).in("id", ids).is("classified_at", null).eq("is_junk", false).eq("category_locked", false);
  const { data: brands0 } = await q;
  // caption evidence per brand: the model can tell STARFACE is skincare from "pimple patches" even when the site is thin
  const evidenceBy = new Map<string, string>();
  if (brands0?.length) {
    const { data: ev } = await sb.from("partnerships").select("brand_id,evidence").in("brand_id", brands0.map((b) => b.id)).neq("status", "rejected").limit(600);
    for (const e of ev || []) { const cur = evidenceBy.get(e.brand_id) || ""; if (cur.length < 220 && e.evidence) evidenceBy.set(e.brand_id, (cur + " · " + String(e.evidence).replace(/\s+/g, " ")).slice(0, 240)); }
  }
  const all = brands0;
  // classify once the site check has run, or when captions already say what the brand sells
  const brands = (all || []).filter((b) => b.site_checked_at || (evidenceBy.get(b.id) || "").length > 30);
  if (!brands.length) return 0;

  const out = await ask(sb,
    `You categorise sponsor brands for a creator-marketing database. For each item decide what the BRAND SELLS, judged from its name, domain, site title, site description and, most usefully, how creators mention it in their sponsored captions (the caption usually names the product). Categories: ${JSON.stringify(CATS)}. Rules: Airbnb/hotels/airlines = Travel; drinkware and kitchen = Home; supplements and hydration = Wellness; apparel = Fashion; activewear = Fitness; skincare, makeup and pimple patches = Beauty; SaaS, commerce tools and B2B services = Business (never use Business for consumer products); toys and kids products = Baby or Parenting. Reply "JUNK" when the name is not a real company (a person, a song, a URL fragment, a generic word, a platform like YouTube). Reply with JSON only: {"<id>": {"category": "<category|JUNK>", "confidence": <0..1>}, ...}. Use confidence under 0.6 when the site info is missing and the name alone is ambiguous.`,
    brands.map((b) => `${b.id} | name: ${b.name} | domain: ${b.domain || b.website || "unknown"} | site title: ${b.site_title || "n/a"} | site description: ${(b.site_description || "n/a").slice(0, 160)} | how creators mention it: ${(evidenceBy.get(b.id) || "n/a").slice(0, 220)}`).join("\n"),
  );
  const now = new Date().toISOString();
  for (const b of brands) {
    const v = out && typeof out === "object" ? out[b.id] : null;
    const cat = typeof v === "string" ? v : String(v?.category || "");
    const conf = typeof v === "object" && v ? Number(v.confidence ?? 0) : cat ? 0.7 : 0;
    if (cat === "JUNK" && conf >= 0.8) { await sb.from("brands").update({ ...(await junkVerdict(sb, b, conf)), classified_at: now }).eq("id", b.id); continue; }
    if (out && cat && cat !== "JUNK" && conf >= MIN_CONFIDENCE) {
      await sb.from("brands").update({ category: norm(cat), category_confidence: conf, classified_at: now }).eq("id", b.id);
    } else if (out) {
      // classified, but not confidently: leave empty so the UI shows Uncategorized, not a guess
      await sb.from("brands").update({ category: null, category_confidence: conf || null, classified_at: now }).eq("id", b.id);
    } else {
      const kw = matchCategory(b.name);
      if (kw !== "Other") await sb.from("brands").update({ category: kw, classified_at: null }).eq("id", b.id).is("category", null);
    }
  }
  log(`brands classified: ${brands.length}${out ? "" : " (no model; keyword fallback, will retry)"}`);
  return brands.length;
}

/**
 * What to do when the model says a name is not a company. It is a judgement from a name and sometimes the wrong
 * website, and hiding is global, so it only hides on its own when nobody else backs the name up. Two or more
 * creators with disclosed deals outrank it: the brand stays visible and goes to the review list.
 */
export function junkDecision(name: string, creatorsWithDeals: number): "hide" | "review" {
  if (isNotABrand(name)) return "hide";
  return creatorsWithDeals >= 2 ? "review" : "hide";
}
async function junkVerdict(sb: SupabaseClient, b: { id: string; name: string }, conf: number): Promise<Record<string, unknown>> {
  const { data } = await sb.from("partnerships").select("creator_id").eq("brand_id", b.id).eq("confidence_label", "High").neq("status", "rejected").limit(400);
  const creators = new Set((data || []).map((r) => r.creator_id)).size, decision = junkDecision(b.name, creators), has = await dbFeatures(sb);
  log(`"${b.name}": model says not a company (${conf}); ${creators} creators have disclosed deals -> ${decision}`);
  const note = `The model read "${b.name}" as not a company (${Math.round(conf * 100)}% sure). ${creators} creator${creators === 1 ? "" : "s"} disclosed a deal with it.`;
  return decision === "hide" ? { is_junk: true, ...(has.brandReview ? { junk_reason: note } : {}) } : has.brandReview ? { review_reason: note } : {};
}

// ── Verticals a brand books ────────────────────────────────────
// {"Tech": 3, "Lifestyle": 1}: distinct creators per creator vertical.
export async function rollupVerticals(sb: SupabaseClient, brandIds: string[]) {
  for (const id of brandIds) {
    const { data: rows } = await sb.from("partnerships").select("creator_id, platform, creators(category)").eq("brand_id", id).neq("status", "rejected");
    const seen = new Map<string, string>();
    for (const r of rows || []) seen.set(r.creator_id, ((r as any).creators?.category as string) || "Other");
    const verticals: Record<string, number> = {};
    for (const cat of seen.values()) verticals[cat] = (verticals[cat] || 0) + 1;
    // affiliate / house brand: one creator is nearly all of the deals
    const perCreator = new Map<string, number>();
    for (const r of rows || []) perCreator.set(r.creator_id, (perCreator.get(r.creator_id) || 0) + 1);
    const total = rows?.length || 0;
    const top = Math.max(0, ...perCreator.values());
    const share = total ? top / total : null;
    const is_affiliate = total >= 8 && share !== null && share >= 0.8;
    const platform_counts: Record<string, number> = {};
    for (const r of rows || []) platform_counts[r.platform] = (platform_counts[r.platform] || 0) + 1;
    await sb.from("brands").update({ verticals, dominant_creator_share: share, is_affiliate, platform_counts }).eq("id", id);
  }
}

// ── Idle backfill ──────────────────────────────────────────────
export async function classifyBackfill(sb: SupabaseClient) {
  if (!(await optionalBudgetOpen(sb))) return;
  const { data: cs } = await sb.from("creators").select("id").is("classified_at", null).order("last_scanned_at", { ascending: false }).limit(3);
  for (const c of cs || []) await classifyCreator(sb, c.id);
  const n = await classifyBrands(sb);
  if (cs?.length || n) {
    // refresh verticals for brands touched by the creators we just classified
    const ids = new Set<string>();
    for (const c of cs || []) {
      const { data } = await sb.from("partnerships").select("brand_id").eq("creator_id", c.id);
      for (const r of data || []) ids.add(r.brand_id);
    }
    await rollupVerticals(sb, [...ids]);
  }
  return (cs?.length || 0) + n;
}
