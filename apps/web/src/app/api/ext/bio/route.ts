import { NextResponse, type NextRequest } from "next/server";
import { profileFromKey } from "@/lib/api-key";
import { supabaseAdmin } from "@/lib/supabase";
import { cleanIgRef, keyIsInsider, printUrl } from "@/lib/ext";
import { igPoolTokens, igPoolSpend, igPoolCoolDown, igPoolIsDead, igPoolBench, type PoolToken } from "@/lib/ig-pool";
import { lookupIgBio, bioContact, IgRateLimitError, type BioEmail } from "@creatorlens/engine";

// POST /api/ext/bio { handles: string[] }   (Scout mode in the Chrome extension, team only)
// For each Instagram handle the extension saw on screen: the emails written in the bio.
//   1. search_cache ("igbio:<handle>", 30 days)          free
//   2. creators already in the index (bio stored by the print)   free
//   3. Instagram's official business_discovery lookup    one call each, capped per hour for the
//      whole app (EXT_BIO_PER_HOUR, default 120) so Scout never starves prints of the app's limit.
// Nothing here reads Instagram's pages: the extension sends usernames, the bio comes from the API.
// A handle comes back as: ok (looked up; emails may be empty), none (personal, private or not found),
// pending (ask again shortly) or limit (hourly cap or Meta's limit reached).
// Auth: Authorization: Bearer sp_… (the user's Sponsorprint key).

export const dynamic = "force-dynamic";

const PER_HOUR = Math.max(0, Number(process.env.EXT_BIO_PER_HOUR || 120));
const MAX_HANDLES = 30;
const LIVE_PER_CALL = 8;
const LANES = 4;
const TIME_BUDGET_MS = 7000;
const FRESH_MS = 30 * 864e5;   // a bio we read
const MISS_MS = 14 * 864e5;    // an account Instagram would not show us
const cacheKey = (h: string) => `igbio:${h}`;

type Cached = { v: 1; src: "live" | "index"; found: boolean; name?: string | null; followers?: number | null; emails?: BioEmail[]; managed?: boolean };
type Row = { handle: string; state: "ok" | "none" | "pending" | "limit"; name?: string | null; followers?: number | null; emails?: BioEmail[]; managed?: boolean; printed?: boolean; print_url?: string | null };

export async function POST(req: NextRequest) {
  const profile = await profileFromKey(req);
  if (!profile) return NextResponse.json({ ok: false, error: "Missing or invalid Sponsorprint key" }, { status: 401 });
  if (!(await keyIsInsider(profile.id))) return NextResponse.json({ ok: false, scout: false, error: "Scout mode is for the Rootfor team" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const handles = [...new Set((Array.isArray(body.handles) ? body.handles : []).map(cleanIgRef).filter(Boolean))].slice(0, MAX_HANDLES) as string[];
  if (!handles.length) return NextResponse.json({ ok: true, results: [], budget: { left: PER_HOUR, per_hour: PER_HOUR } });

  const admin = supabaseAdmin();
  const hourAgo = new Date(Date.now() - 3600e3).toISOString();
  const [{ data: cachedRows }, { data: indexRows }, { count: usedThisHour }] = await Promise.all([
    admin.from("search_cache").select("key,results,created_at").in("key", handles.map(cacheKey)),
    admin.from("creators").select("handle,display_name,followers,bio,last_scanned_at").eq("platform", "instagram").in("handle", handles),
    admin.from("search_cache").select("key", { count: "exact", head: true }).like("key", "igbio:%").eq("results->>src", "live").gt("created_at", hourAgo),
  ]);

  const index = new Map((indexRows || []).map((c) => [String(c.handle).toLowerCase(), c]));
  const cache = new Map((cachedRows || []).map((c) => [c.key as string, c]));
  const out = new Map<string, Row>();
  const toCache: { key: string; results: Cached; created_at: string }[] = [];
  const now = new Date().toISOString();
  const row = (handle: string, c: Cached): Row => {
    const printed = !!index.get(handle)?.last_scanned_at;
    return c.found
      ? { handle, state: "ok", name: c.name ?? null, followers: c.followers ?? null, emails: c.emails || [], managed: !!c.managed, printed, print_url: printed ? printUrl({ platform: "instagram", handle }) : null }
      : { handle, state: "none" };
  };

  const live: string[] = [];
  for (const h of handles) {
    const hit = cache.get(cacheKey(h));
    const c = hit?.results as Cached | undefined;
    if (hit && c?.v === 1 && Date.now() - new Date(hit.created_at).getTime() < (c.found ? FRESH_MS : MISS_MS)) { out.set(h, row(h, c)); continue; }
    const known = index.get(h);
    if (known && known.bio != null) {
      const contact = bioContact(known.bio, { handle: h, name: known.display_name });
      const fresh: Cached = { v: 1, src: "index", found: true, name: known.display_name || h, followers: known.followers ?? null, emails: contact.emails, managed: contact.managed };
      toCache.push({ key: cacheKey(h), results: fresh, created_at: now });
      out.set(h, row(h, fresh)); continue;
    }
    live.push(h);
  }

  // Live lookups: a few per request, inside the hourly cap, spread over the token pool.
  let left = Math.max(0, PER_HOUR - (usedThisHour || 0));
  let limited = left <= 0;
  if (live.length && !limited) {
    const tokens = await igPoolTokens();
    if (!tokens.length) limited = true;   // every token is cooling down (Meta's own limit)
    else {
      const queue = live.slice(0, Math.min(LIVE_PER_CALL, left));
      const started = Date.now();
      const spent = new Map<string, number>();
      const lane = async (tok: PoolToken) => {
        let errors = 0;
        while (queue.length && !limited && errors < 2 && Date.now() - started < TIME_BUDGET_MS) {
          const h = queue.shift()!;
          try {
            const p = await lookupIgBio(tok, h);
            spent.set(tok.id, (spent.get(tok.id) || 0) + 1); left--;
            const contact = p ? bioContact(p.biography, { handle: h, name: p.name }) : null;
            const fresh: Cached = p && contact ? { v: 1, src: "live", found: true, name: p.name, followers: p.followers, emails: contact.emails, managed: contact.managed } : { v: 1, src: "live", found: false };
            toCache.push({ key: cacheKey(h), results: fresh, created_at: now });
            out.set(h, row(h, fresh));
          } catch (e) {
            if (e instanceof IgRateLimitError) { limited = true; await igPoolCoolDown(tok.id, e).catch(() => {}); }
            else if (igPoolIsDead(tok, e)) { await igPoolBench(tok.id, e).catch(() => {}); console.warn("ext/bio: Instagram connection benched", tok.igUserId); return; }   // this lane's token is gone
            else { errors++; console.warn("ext/bio lookup failed", h, String((e as Error)?.message || e).slice(0, 160)); }
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(LANES, queue.length) }, (_, i) => lane(tokens[i % tokens.length])));
      await Promise.all([...spent].map(([id, n]) => igPoolSpend(id, n).catch(() => {})));
    }
  }
  if (toCache.length) await admin.from("search_cache").upsert(toCache).then(({ error }) => { if (error) console.warn("ext/bio cache write failed", error.message); });

  if (left <= 0) limited = true;
  for (const h of handles) if (!out.has(h)) out.set(h, { handle: h, state: limited ? "limit" : "pending" });
  return NextResponse.json({ ok: true, results: handles.map((h) => out.get(h)), budget: { left: Math.max(0, left), per_hour: PER_HOUR, limited } });
}
