// Watchlist keeper. Runs with the nightly job: for every watched creator,
// (1) diff the brands on their print against what the watcher last saw and
// log the new ones, (2) if the print is older than WATCH_REPRINT_DAYS (default 21),
// queue a fresh one (free, source=watchlist), at most WATCH_NIGHTLY_CAP a night
// (default 25), oldest print first. Rootfor's own roster re-prints run first and weekly;
// the watchlist uses whatever Instagram room is left.
import type { SupabaseClient } from "@supabase/supabase-js";
import { withoutGuess } from "@creatorlens/engine";
import { allRows } from "./scanrecord";

const log = (...a: unknown[]) => console.log(new Date().toISOString(), "[watch]", ...a);
const WEEK = 7 * 864e5;
/** A brand counts as new on a print only when its last deal is recent. A brand that was un-hidden, renamed or found further back is not news. */
export function newOnPrint(wall: { brand: string; last_seen?: string | null }[], known: string[], now = Date.now()) {
  const had = new Set(known.map(withoutGuess));
  return wall.filter((b) => !had.has(withoutGuess(b.brand)) && !!b.last_seen && now - Date.parse(b.last_seen) < 60 * 864e5);
}
/** Accounts the platform says are not there: private, personal, renamed or gone. They used to fail every night, take places from
 *  creators who can be read, and raise an alert each. After three tries in thirty days they are left alone for the
 *  rest of them. Counts only the platform's own "no such account", and only since the last time the account was read (`lastRead`, by the same key). */
export function notThere(failed: { platform: string; handle: string; error: string | null; finished_at?: string | null }[], lastRead: Map<string, number> = new Map()): Set<string> {
  const tries = new Map<string, number>();
  for (const f of failed) if (/\bsub=2207013\b|channel not found/i.test(String(f.error || ""))) { const k = `${f.platform}:${String(f.handle).replace(/^@/, "").toLowerCase()}`; if (!f.finished_at || Date.parse(f.finished_at) > (lastRead.get(k) || 0)) tries.set(k, (tries.get(k) || 0) + 1); }
  return new Set([...tries].filter(([, n]) => n >= 3).map(([k]) => k));
}
// Instagram re-prints are spread out (one every few minutes) so a nightly batch never trips Meta's app-wide limit.
const IG_GAP_MS = (60 / Math.max(1, Number(process.env.IG_SCANS_PER_HOUR || 15))) * 60e3;
let igSlot = 0;
const WATCH_REPRINT_MS = Math.max(1, Number(process.env.WATCH_REPRINT_DAYS || 21)) * 864e5;
const WATCH_NIGHTLY_CAP = Math.max(0, Number(process.env.WATCH_NIGHTLY_CAP || 25));
const runAfter = (platform: string) => platform === "instagram" ? new Date(Date.now() + (igSlot++) * IG_GAP_MS).toISOString() : new Date().toISOString();

export async function keepWatch(sb: SupabaseClient): Promise<number> {
  const { data: watches } = await sb.from("watchlist").select("user_id,platform,handle,known_brands,roster_creator_id");
  let events = 0, queued = 0;
  const stale: { w: any; at: number }[] = [];
  const absent = await allRows<any>((a, b) => sb.from("scan_jobs").select("platform,handle,error,finished_at").eq("status", "failed").eq("source", "watchlist").gt("finished_at", new Date(Date.now() - 30 * 864e5).toISOString()).order("id").range(a, b) as any).catch(() => []), lastRead = new Map<string, number>(), due: { w: any; at: number; key: string }[] = [];
  const seen = new Set<string>();
  for (const w of watches || []) {
    const { data: c } = await sb.from("creators").select("id,last_scanned_at").eq("platform", w.platform).ilike("handle", w.handle).maybeSingle();
    if (c) {
      const { data: wall } = await sb.from("brand_wall_mv").select("brand_id,brand,deals,last_seen").eq("creator_id", c.id).eq("is_junk", false).eq("is_self_brand", false);
      const known = (w.known_brands || []) as string[], fresh = newOnPrint((wall || []) as any[], known) as any[];
      if (fresh.length && known.length > 0) {   // first check just baselines
        await sb.from("watch_events").insert({ user_id: w.user_id, platform: w.platform, handle: w.handle, roster_creator_id: w.roster_creator_id || null, new_brands: fresh.map((b) => ({ brand: b.brand, brand_id: b.brand_id, deals: b.deals })) });
        events++;
      }
      await sb.from("watchlist").update({ known_brands: (wall || []).map((b) => b.brand), last_checked_at: new Date().toISOString() }).eq("user_id", w.user_id).eq("platform", w.platform).eq("handle", w.handle);
    }
    // the same creator watched by several roster creators is one re-print
    const key = `${w.platform}:${String(w.handle).toLowerCase()}`;
    const at = c?.last_scanned_at ? new Date(c.last_scanned_at).getTime() : 0;
    lastRead.set(key, at);
    if (!seen.has(key) && Date.now() - at > WATCH_REPRINT_MS) { seen.add(key); due.push({ w, at, key }); }
  }
  const gone = notThere(absent, lastRead); stale.push(...due.filter((d) => !gone.has(d.key)));
  stale.sort((a, b) => a.at - b.at);
  for (const { w } of stale) {
    if (queued >= WATCH_NIGHTLY_CAP) break;
    const { data: existing } = await sb.from("scan_jobs").select("id").eq("platform", w.platform).ilike("handle", w.handle).in("status", ["queued", "running", "rate_limited"]).limit(1);
    if (!existing?.length) { await sb.from("scan_jobs").insert({ user_id: w.user_id, platform: w.platform, handle: w.handle, priority: 6, source: "watchlist", run_after: runAfter(w.platform) }); queued++; }
  }
  log((watches || []).length, "watched,", events, "events,", stale.length, "due,", queued, "re-prints queued (cap", WATCH_NIGHTLY_CAP + "),", gone.size, "accounts not found and left alone");
  return (watches || []).length;
}

/** Roster re-prints. Every roster creator on Instagram or YouTube gets a fresh public print once a week
 *  (free, source=roster), so the engagement page, follower history and lane comparisons stay current even
 *  before the creator connects their own account. Runs with the nightly job. */
export async function keepRoster(sb: SupabaseClient): Promise<number> {
  igSlot = 0;   // runs before the watchlist keeper, so Rootfor's own creators take the first slots
  const { data: rows } = await sb.from("roster_creators").select("id,user_id,platform,handle").in("platform", ["instagram", "youtube"]);
  let queued = 0;
  const seen = new Set<string>();
  for (const r of rows || []) {
    const handle = String(r.handle || "").replace(/^@/, "").trim().toLowerCase();
    if (!handle) continue;
    const key = `${r.platform}:${handle}`; if (seen.has(key)) continue; seen.add(key);
    const { data: c } = await sb.from("creators").select("id,last_scanned_at").eq("platform", r.platform).ilike("handle", handle).maybeSingle();
    const stale = !c?.last_scanned_at || Date.now() - new Date(c.last_scanned_at).getTime() > WEEK;
    if (!stale) continue;
    const { data: existing } = await sb.from("scan_jobs").select("id").eq("platform", r.platform).ilike("handle", handle).in("status", ["queued", "running", "rate_limited"]).limit(1);
    if (existing?.length) continue;
    await sb.from("scan_jobs").insert({ user_id: r.user_id, platform: r.platform, handle, priority: 2, source: "roster", run_after: runAfter(r.platform) });
    queued++;
  }
  log("roster:", (rows || []).length, "rows,", queued, "weekly re-prints queued");
  return queued;
}
