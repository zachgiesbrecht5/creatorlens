// Scan worker. Polls scan_jobs, runs the engine, writes to the shared pool.
// Run one instance (Railway/Fly/Render background service, or `npm run dev:worker`).
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, YT_API_KEY, YT_DAILY_BUDGET (default 9000),
//      ANTHROPIC_API_KEY (optional: creator verticals + brand categories via Claude)

import { createClient } from "@supabase/supabase-js";
import {
  scanYouTube, scanInstagram, addLearnedAliases, isLearnable, IgRateLimitError, brandedContentSearch, cleanLearned, lookupAlias, relationshipFor, EXTENDS, betterName, isGuess, isMassSponsor, withoutGuess,
  type ScanResult, type PartnershipRow, type DetectContext, type LabelledPost, nameKey,
} from "@creatorlens/engine";
import { loadVocabulary } from "@creatorlens/engine/vocabulary";
import { classifyCreator, classifyBrands, rollupVerticals, classifyBackfill } from "./classify";
import { flags } from "./flags";
import { allRows, brandHomes, dbFeatures, readThatFar, forgetFeatures, missingColumn, saveCoverage, saveItems, saveShadow, supersede, readDecisions, respectDecisions, NO_DECISIONS, isUnsure } from "./scanrecord";
import { siteFits } from "./sites";

const env = (k: string, d?: string) => {
  const v = process.env[k] ?? d;
  if (v === undefined || v === "" || v === "PASTE_ME") throw new Error(`Env ${k} is missing or still a placeholder`);
  return v;
};
const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const YT_API_KEY = env("YT_API_KEY");
const YT_DAILY_BUDGET = Number(env("YT_DAILY_BUDGET", "9000"));
const POLL_MS = 1500;
const CONCURRENCY = Math.max(1, Number(process.env.WORKER_CONCURRENCY || 8));   // scans in flight at once
const WORKER_ID = `${process.env.RAILWAY_REPLICA_ID || process.env.HOSTNAME || "worker"}-${Math.random().toString(36).slice(2, 6)}`;
let inFlight = 0;
const F = flags();
// Both new detectors tell names from ordinary words with a dictionary. Without it they miss more than the old ones, so go back to those and say so.
const words = loadVocabulary();                                                                       // also used to judge guessed websites
const noDictionary = (F.ig !== "v1" || F.yt !== "v1") && words === 0;
if (noDictionary) { F.ig = "v1"; F.yt = "v1"; }
// Meta's limit is app-wide (code 4 blocks every token at once), so Instagram public scans are paced across the
// whole worker instead of firing a nightly batch all at once. ~10-12 Graph calls per scan.
const IG_SCANS_PER_HOUR = Math.max(1, Number(process.env.IG_SCANS_PER_HOUR || 15));
const jitter = (min: number, spread: number) => min + Math.random() * spread;
/** A deferral that should not count as a failed attempt (pacing, cooldowns, app-wide limit). */
const wait = (msg: string, minutes: number) => Object.assign(new Error(msg), { wait: minutes });

// Caption parsing sometimes drags in divider lines or a stray slash ("Eufy -----------", "\\ Anthropic").
const cleanBrandName = (name: string) => name.replace(/\s+-{3,}.*$/, "").replace(/^[\\/|\s]+/, "").trim() || name;
const brandKey = nameKey;
// Strip lone UTF-16 surrogates (an emoji cut in half by slice()) and null bytes; Postgres
// rejects the whole batch as "invalid input syntax for type json" otherwise.
// deep version for jsonb payloads (performance): every string inside gets the same treatment
function cleanDeep<T>(v: T): T {
  if (typeof v === "string") return cleanText(v);
  if (Array.isArray(v)) return v.map(cleanDeep) as unknown as T;
  if (v && typeof v === "object") { const o: any = {}; for (const [k, x] of Object.entries(v as any)) o[k] = cleanDeep(x); return o; }
  return v;
}
function cleanText<T>(v: T): T {
  if (typeof v !== "string") return v;
  return (v as string).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "").replace(/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "$1").replace(/\u0000/g, "") as unknown as T;
}
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

// ── brand_wall_mv refresh (debounced) ───────────────────────────
let wallRefreshing: Promise<void> | null = null; let wallDirty = false;
async function refreshBrandWall(): Promise<void> {
  if (wallRefreshing) { wallDirty = true; return wallRefreshing; }
  wallRefreshing = (async () => {
    do { wallDirty = false; const { error } = await sb.rpc("refresh_brand_wall"); if (error) log("brand_wall refresh failed", error.message); } while (wallDirty);
  })().finally(() => { wallRefreshing = null; });
  return wallRefreshing;
}

// ── Token pool for Instagram ───────────────────────────────────
async function pickIgToken() {
  const { data } = await sb.from("ig_connections").select("*")
    .eq("healthy", true).eq("api_host", "facebook").or(`cooldown_until.is.null,cooldown_until.lt.${new Date().toISOString()}`)
    .limit(50);
  const bucket = new Date(); bucket.setMinutes(0, 0, 0);
  // Least-used connection THIS hour. A count left over from an earlier hour is zero: sorting on the raw
  // column kept picking one connection forever while another sat on a stale "30 calls" from days ago.
  const used = (c: any) => (c.hour_bucket && new Date(c.hour_bucket).getTime() === bucket.getTime() ? c.calls_this_hour || 0 : 0);
  const t = (data || []).sort((a: any, b: any) => used(a) - used(b))[0];
  if (!t) return null;
  const sameHour = t.hour_bucket && new Date(t.hour_bucket).getTime() === bucket.getTime();
  await sb.from("ig_connections").update({ hour_bucket: bucket.toISOString(), calls_this_hour: (sameHour ? t.calls_this_hour : 0) + 2 }).eq("id", t.id);
  return { id: t.id as string, igUserId: t.ig_user_id as string, accessToken: t.access_token as string };
}

async function coolDownToken(id: string, err: string, minutes = 45) {
  const until = new Date(Date.now() + minutes * 60 * 1000).toISOString();
  await sb.from("ig_connections").update({ cooldown_until: until, last_error: err.substring(0, 300) }).eq("id", id);
}
/** Code 4: the app itself is over its hourly limit, so every Business-login token is blocked, not just this one. */
async function coolDownAllTokens(err: string, minutes = 60) {
  const until = new Date(Date.now() + minutes * 60 * 1000).toISOString();
  await sb.from("ig_connections").update({ cooldown_until: until, last_error: err.substring(0, 300) }).eq("api_host", "facebook").eq("healthy", true);
}
async function igScansLastHour(): Promise<number> {
  const { count } = await sb.from("scan_jobs").select("id", { count: "exact", head: true }).eq("platform", "instagram")
    .in("status", ["running", "done", "failed"]).gt("started_at", new Date(Date.now() - 3600e3).toISOString());
  return count ?? 0;
}
/** Minutes until the first token comes off cooldown (or 30 if none are healthy at all). */
async function minutesUntilTokenFree(): Promise<number> {
  const { data } = await sb.from("ig_connections").select("cooldown_until").eq("healthy", true).eq("api_host", "facebook").order("cooldown_until", { ascending: true }).limit(1);
  const t = data?.[0]?.cooldown_until ? new Date(data[0].cooldown_until).getTime() : 0;
  return t ? Math.max(1, (t - Date.now()) / 60e3) : 30;
}

// ── House YouTube quota ────────────────────────────────────────
async function ytBudgetLeft(): Promise<number> {
  const day = new Date().toISOString().substring(0, 10);
  const { data } = await sb.from("house_quota").select("yt_units").eq("day", day).maybeSingle();
  return YT_DAILY_BUDGET - (data?.yt_units ?? 0);
}
async function ytBudgetSpend(units: number) {
  const day = new Date().toISOString().substring(0, 10);
  const { data } = await sb.from("house_quota").select("yt_units").eq("day", day).maybeSingle();
  await sb.from("house_quota").upsert({ day, yt_units: (data?.yt_units ?? 0) + units });
}

// ── Learned aliases ────────────────────────────────────────────
let aliasesLoadedAt = 0, aliasesReady = false, aliasesReading: Promise<boolean> | null = null;
/** Resolves true when the learned names are in memory. Eight scans run at once and share them, so all of them wait for the same read:
 *  a scan that starts without the names finds fewer brands than the one before it. */
function ensureLearnedAliases(): Promise<boolean> {
  if (aliasesReady && Date.now() - aliasesLoadedAt < 10 * 60 * 1000) return Promise.resolve(true);
  return (aliasesReading ||= (async () => {
    try {
      // The table passed 1,000 names, the most one request returns, so the rest were silently never loaded.
      const data = await allRows<{ key: string; name: string }>((a, b) => sb.from("learned_aliases").select("key,name").eq("approved", true).order("key").range(a, b) as any);
      if (data.length) addLearnedAliases(cleanLearned(Object.fromEntries(data.map((r) => [r.key, r.name])), lookupAlias, EXTENDS));
      aliasesLoadedAt = Date.now(); aliasesReady = true;
    } catch (e: any) { log("learned names could not be read", e?.message); }                      // names from an earlier read stay in memory
    aliasesReading = null;
    return aliasesReady;
  })());
}

// ── What the second Instagram detector knows besides the caption ──
let igContext: DetectContext | null = null, igContextAt = 0, igContextReading: Promise<DetectContext | null> | null = null;
/** Null when it could not be read and nothing older is in memory. */
function ensureIgContext(): Promise<DetectContext | null> {
  if (igContext && Date.now() - igContextAt < 30 * 60e3) return Promise.resolve(igContext);
  return (igContextReading ||= (async () => {
    try {
      const [creators, brands] = await Promise.all([
        allRows<{ handle: string }>((a, b) => sb.from("creators").select("handle").eq("platform", "instagram").order("id").range(a, b) as any),
        allRows<{ name: string; ig_handle: string }>((a, b) => sb.from("brands").select("name,ig_handle").not("ig_handle", "is", null).eq("is_junk", false).order("id").range(a, b) as any),
      ]);
      const ours = new Set(creators.map((c) => String(c.handle).toLowerCase())), named = new Map(brands.map((b) => [brandKey(b.ig_handle), withoutGuess(b.name)]));
      igContext = { isCreator: (h) => ours.has(h.toLowerCase()), brandByHandle: (h) => named.get(h) }; igContextAt = Date.now();
    } catch (e: any) { log("brand handles could not be read", e?.message); }
    igContextReading = null;
    return igContext;
  })());
}
let labelsRestUntil = 0;
/** Instagram's own paid-partnership labels for a creator, or undefined when that source is off or did not answer. */
async function readLabels(handle: string): Promise<LabelledPost[] | undefined> {
  if (!F.labelToken || F.ig === "v1" || Date.now() < labelsRestUntil) return undefined;
  try { return (await brandedContentSearch(F.labelToken, handle)).posts; }
  catch (e: any) {
    const error = String(e?.message || e).slice(0, 200), refused = e instanceof IgRateLimitError || /code=(?:10|190|200|2\d\d)\b/.test(error);
    labelsRestUntil = Date.now() + (refused ? 60 : 5) * 60e3;                                    // a refused or busy login is asked again in an hour, not on every scan
    await alertOnce(sb, "Instagram label source did not answer; prints are read from captions only until it does", { handle, error });
    return undefined;
  }
}

// ── Persist a scan ─────────────────────────────────────────────
/** `whole`: the scan had everything it needed to be compared with the last one (learned names, brand handles, full length). */
async function persist(job: any, result: ScanResult, whole: boolean) {
  const c = result.creator;
  const { data: creator, error: ce } = await sb.from("creators").upsert({
    platform: result.platform, external_id: c.externalId, handle: c.handle, display_name: cleanText(c.displayName),
    followers: c.followers, avatar_url: c.avatar, bio: cleanText(c.bio), last_scanned_at: new Date().toISOString(),
  }, { onConflict: "platform,external_id" }).select("id,scan_count,first_scanned_by").single();
  if (ce || !creator) throw new Error("creator upsert failed: " + ce?.message);
  await sb.from("creators").update({ scan_count: (creator.scan_count ?? 0) + 1, first_scanned_by: creator.first_scanned_by ?? job.user_id }).eq("id", creator.id);

  // brands
  const homes = await brandHomes(sb, brandKey);
  if (homes.size) for (const r of result.rows) { const to = homes.get(brandKey(r.brand)); if (to) { r.brand = isGuess(r.brand) ? `${to} (?)` : to; r.isMassSponsor = isMassSponsor(to.toLowerCase()); } }      // "Demcoproducts" is filed under Demco
  const names = new Map<string, PartnershipRow>();
  for (const r of result.rows) { const k = brandKey(r.brand), had = names.get(k); if (!had || (isGuess(had.brand) && !isGuess(r.brand))) names.set(k, r); }
  const stored = new Map<string, { name: string; locked: boolean }>(), keys = [...names.keys()].filter(Boolean);
  for (let i = 0; i < keys.length; i += 200) { const { data, error } = await sb.from("brands").select("key,name,name_locked").in("key", keys.slice(i, i + 200)); if (error) throw new Error("brand names could not be read: " + error.message); for (const b of data || []) stored.set(b.key, { name: b.name, locked: !!b.name_locked }); }
  const brandIds = new Map<string, string>(); let unsaved = 0;
  for (const [key, r] of names) {
    if (!key) continue;
    const { data: b } = await sb.from("brands").upsert({ key, name: stored.get(key)?.locked ? stored.get(key)!.name : betterName(stored.get(key)?.name, cleanBrandName(r.brand), lookupAlias(key)), is_mass_sponsor: r.isMassSponsor }, { onConflict: "key", ignoreDuplicates: false }).select("id").single();
    if (b) brandIds.set(key, b.id); else unsaved++;
  }

  const has = await dbFeatures(sb, true), detector = result.coverage?.detector || "v1";
  // What a person has settled stays settled: the scanner does not write over that row, and does not bring the same post back as unsure.
  const decided = has.relationship ? await readDecisions(sb, creator.id) : NO_DECISIONS;
  const seen = new Set(result.rows.map((r) => `${brandIds.get(brandKey(r.brand))}|${r.contentId}`));      // before anything is dropped: a reading kept back is still a reading
  result.rows = respectDecisions(result.rows, decided, (r) => brandIds.get(brandKey(r.brand)), result.platform === "youtube");
  // partnerships (upsert on creator+brand+content so rescans refresh rather than duplicate)
  const rows = result.rows.map((r) => ({
    creator_id: creator.id, brand_id: brandIds.get(brandKey(r.brand)), platform: r.platform,
    content_id: r.contentId, content_title: cleanText(r.contentTitle), content_url: r.contentUrl,
    published_at: r.publishedAt || null, views: r.views, thumbnail: r.thumbnail,
    confidence_score: r.confidenceScore, confidence_label: r.confidenceLabel,
    signal_type: r.signalType, evidence: cleanText(r.evidence), scanned_at: new Date().toISOString(),
    ...(has.relationship ? { relationship: relationshipFor(r), needs_review: r.review ?? isUnsure(r.brand), sources: r.sources ?? null, detector } : {}),
  })).filter((r) => r.brand_id);
  // The same brand can be detected twice in one piece of content (e.g. title +
  // description). Postgres rejects duplicate keys within a single upsert, so
  // keep the highest-confidence row per (creator, brand, content).
  const byKey = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const k = `${r.brand_id}|${r.content_id}`;
    const prev = byKey.get(k);
    if (!prev || (r.confidence_score ?? 0) > (prev.confidence_score ?? 0)) byKey.set(k, r);
  }
  // brand Instagram handles from the captions (for the brand watch)
  try {
    const handles = new Map<string, string>();
    for (const r of result.rows) if ((r as any).brandHandle) { const bid = brandIds.get(brandKey(r.brand)); if (bid && !handles.has(bid)) handles.set(bid, (r as any).brandHandle); }
    if (handles.size) {
      const { data: known } = await sb.from("brands").select("id,ig_handle").in("id", [...handles.keys()]);
      for (const k of known || []) if (!k.ig_handle && handles.get(k.id)) await sb.from("brands").update({ ig_handle: handles.get(k.id) }).eq("id", k.id);
    }
  } catch (e: any) { log("brand handle note failed", e?.message); }
  const dedup = [...byKey].filter(([k]) => !decided.confirmed.has(k)).map(([, r]) => r);
  for (let i = 0; i < dedup.length; i += 500) {
    const save = (rows: Record<string, unknown>[]) => sb.from("partnerships").upsert(rows, { onConflict: "creator_id,brand_id,content_id" });
    let { error } = await save(dedup.slice(i, i + 500));
    if (error && missingColumn(error.message)) {                                                  // migration 0079 was rolled back while this worker was running
      forgetFeatures();
      ({ error } = await save(dedup.slice(i, i + 500).map((r) => { const { relationship: _r, needs_review: _n, sources: _s, detector: _d, ...plain } = r as any; return plain; })));
    }
    if (error) throw new Error("partnership upsert failed: " + error.message);
  }
  // Rows for posts that were read again and no longer match: kept, but taken off the print.
  if (F.supersede && whole && !unsaved) {
    try { const s = await supersede(sb, creator.id, detector, result.readIds, seen, !!result.coverage?.sources?.includes("instagram_label")); if (s.held) await alert(sb, `kept ${s.held} rows a re-scan did not find again: too many at once for @${c.handle}`, { creator_id: creator.id, detector }); if (s.retired || s.restored) log(`@${c.handle}: ${s.retired} out-of-date rows retired, ${s.restored} restored`); }
    catch (e: any) { log("supersede failed", e?.message); }
  }
  await saveCoverage(sb, job.id, creator.id, result.coverage).catch((e: any) => log("coverage failed", e?.message));
  await saveShadow(sb, job.id, creator.id, result.platform, result.shadow, result.readIds).catch((e: any) => log("shadow failed", e?.message));
  if (F.captions) await saveItems(sb, creator.id, result.platform, result.items, cleanText).catch((e: any) => log("captions failed", e?.message));

  // brand rollups + alias learning
  for (const id of new Set(brandIds.values())) try {
    // Counts mean disclosed deals: High, or Medium with a real signal (code, gifted, partner tag).
    // Low rows (a topic hashtag, a bare link to the brand's site) are kept for the print but never counted.
    const aggAll = await allRows<{ creator_id: string; published_at: string | null; confidence_label: string; signal_type: string | null }>((a, b) => sb.from("partnerships").select("creator_id,published_at,confidence_label,signal_type").eq("brand_id", id).neq("status", "rejected").order("id").range(a, b) as any);
    const agg = aggAll.filter((a) => a.confidence_label === "High" || (a.confidence_label === "Medium" && a.signal_type && !/^affiliate$/i.test(String(a.signal_type).trim())));
    const deals = agg.length;
    const creators = new Set(agg.map((a) => a.creator_id)).size;
    const last = agg.map((a) => a.published_at).filter(Boolean).sort().pop();
    await sb.from("brands").update({ deal_count: deals, creator_count: creators, last_seen: last ? String(last).substring(0, 10) : null }).eq("id", id);
    const strong = agg.filter((a) => a.confidence_label === "High").length;
    const { data: b } = await sb.from("brands").select("name,key").eq("id", id).single();
    if (b && isLearnable(b.name, strong)) await sb.from("learned_aliases").upsert({ key: b.key, name: b.name, deal_count: strong }, { onConflict: "key" });
  } catch (e: any) { log("brand totals not updated", id, e?.message); }                             // the deals are saved; a count can wait for the next scan

  // categories: creator vertical (every scan, so a changed bio re-files them),
  // brand categories for anything new, then the verticals rollup.
  const touched = [...new Set(brandIds.values())];
  try {
    // brand_wall_mv is materialized (the live view cost 2-3 s per read); refresh it so the print shows its deals, then mark done.
    await refreshBrandWall();
    // Mark done first so the print shows up, then enrich in the background.
    await sb.from("scan_jobs").update({ status: "done", finished_at: new Date().toISOString(), rows_found: result.rows.length }).eq("id", job.id);
    classifyCreator(sb, creator.id, true).then(() => explainCreatorDeals(sb, creator.id)).catch((e: any) => log("enrich failed", e?.message));
    if (result.mentions?.length) await sb.from("creators").update({ mentions: result.mentions }).eq("id", creator.id);
    if (result.performance) {
      result.performance = cleanDeep(result.performance);
      { const { error: perr } = await sb.from("creators").update({ performance: result.performance }).eq("id", creator.id); if (perr) log("performance save failed", result.creator.handle, perr.message); }
      const pf = result.performance;
      await sb.from("performance_snapshots").insert({ creator_id: creator.id, followers: result.creator.followers || null, items: pf.items, median: pf.median, metric_label: pf.metric_label, top: pf.top.slice(0, 5).map((t) => ({ title: t.title.slice(0, 120), url: t.url, published_at: t.published_at, metric: t.metric, kind: t.kind, hook: t.hook, sponsored: t.sponsored })), hooks: pf.hooks, formats: pf.formats }).then(() => {});
      // spoken hooks (Deepgram) and cover/frame reads (Anthropic) are independent; neither blocks the other
      // voice first, then eyes, one after the other: both rewrite the performance block, so they must not overlap
      readHooks(sb, creator.id).catch((e: any) => log("hooks failed", String(e?.message || e).slice(0, 160)))
        .then(() => readCovers(sb, creator.id)).catch((e: any) => { if (!noteModelError(e)) log("covers failed", String(e?.message || e).slice(0, 160)); });
    }
    if (job.source === "discover") await sb.from("creators").update({ is_public: true, discovered_at: new Date().toISOString(), discover_reason: job.note || null }).eq("id", creator.id);
    // resolve sites for new brands first so the classifier sees the brand's own page (cap per scan; backfill gets the rest)
    const { data: fresh } = await sb.from("brands").select("id,key,name,domain,website,website_locked,name_locked").in("id", touched).is("site_checked_at", null).order("deal_count", { ascending: false }).limit(12);
    for (const b of fresh || []) { try { await resolveBrandSite(b); } catch (e: any) { log("site check failed", b.name, e?.message); } }
    await classifyBrands(sb, touched);
    await rollupVerticals(sb, touched);
  } catch (e: any) { log("classify failed:", e?.message); }
  return creator.id;
}

// ── Job loop ───────────────────────────────────────────────────
async function runJob(job: any) {
  // (status/started_at/attempts are set by claim_scan_jobs)
  let whole = await ensureLearnedAliases();
  let result: ScanResult;
  if (job.platform === "youtube") {
    if ((await ytBudgetLeft()) < 200) throw Object.assign(new Error("House YouTube quota nearly exhausted for today"), { retry: 60 });
    const quick = job.source === "neighborhood" || job.source === "discover" || job.source === "scout"; if (quick) whole = false;
    result = await scanYouTube(YT_API_KEY, job.handle, { ...(quick ? { lookbackDays: 365, maxVideos: 150 } : {}), detector: F.yt });
    await ytBudgetSpend(result.quotaUnits);
  } else if (job.platform === "instagram") {
    // background re-prints (watchlist, roster, discover...) respect the hourly pace; a person's own scan skips the queue
    const background = !!job.source && job.source !== "roster";   // Rootfor roster re-prints are never held back
    if (background) {
      const used = await igScansLastHour();
      if (used > IG_SCANS_PER_HOUR) throw wait(`Paced: ${used} Instagram scans in the last hour (limit ${IG_SCANS_PER_HOUR})`, jitter(10, 30));
    }
    const tok = await pickIgToken();
    if (!tok) throw wait("Waiting for an Instagram token to come off cooldown", jitter(await minutesUntilTokenFree(), 30));
    try {
      const quick = job.source === "neighborhood" || job.source === "discover";
      const context = F.ig === "v1" ? undefined : await ensureIgContext(); if (quick || context === null) whole = false;
      const deep = F.deepPosts && (!job.source || job.source === "roster") && !(await readThatFar(sb, job.handle, F.deepPosts, F.ig === "v2" ? "v2" : "v1").catch(() => true)) ? F.deepPosts : undefined;      // once for each creator, not at every re-print
      result = await scanInstagram(tok, job.handle, quick ? 120 : deep, { detector: F.ig, quick, context: context || undefined, labels: quick ? undefined : await readLabels(job.handle) });
      if (result.limited) { if (result.limited.appWide) await coolDownAllTokens(result.limited.message); else await coolDownToken(tok.id, result.limited.message); log(`@${job.handle}: Instagram's limit came up after ${result.itemsChecked} posts; keeping them`); }
    } catch (e: any) {
      if (e instanceof IgRateLimitError) {
        if (e.appWide) { await coolDownAllTokens(e.message); throw wait("Meta app limit reached; all Instagram scans paused for an hour", jitter(60, 45)); }
        await coolDownToken(tok.id, e.message);
        throw wait(`Token @${tok.igUserId} rate limited; retrying on another`, jitter(5, 15));
      }
      // The connection itself is dead (Meta no longer recognises its account id, or the token was revoked):
      // bench it for a day, tell the admin, and retry this print on another connection right away.
      const msg = String(e?.message || "");
      if (msg.includes(tok.igUserId) || /code=190\b/.test(msg)) {
        await coolDownToken(tok.id, "Meta rejected this Instagram connection (reconnect it in Settings): " + msg.slice(0, 160), 24 * 60);
        await alert(sb, "Instagram connection benched for 24h; needs reconnecting", { ig_user_id: tok.igUserId, error: msg.slice(0, 200) });
        throw wait("That Instagram connection was rejected by Meta; retrying on another", 0.2);
      }
      throw e;
    }
  } else {
    throw new Error("TikTok has no commercial API; log TikTok deals manually.");
  }
  const creatorId = await persist(job, result, whole);
  await sb.from("scan_jobs").update({
    status: "done", creator_id: creatorId, finished_at: new Date().toISOString(),
    items_checked: result.itemsChecked, rows_found: result.rows.length, quota_units: result.quotaUnits,
  }).eq("id", job.id);
  log(`done ${job.platform}/@${job.handle}: ${result.itemsChecked} items, ${result.rows.length} rows, ${result.quotaUnits} units`);
}


// ── Brand website resolution ────────────────────────────────
// A brand that has no reachable website is usually a parsing artefact
// ("Https", "Choice Bank And"). We try, in order: a URL in the evidence text
// that contains the brand key, <key>.com, <firstword>.com. Verified with a
// short GET (some sites reject HEAD). Result drives the link in the UI and
// the "unverified" filter.
const JUNK_NAME_RE = /^(?:https?|www|http|my friends|the team|our friends)$|https?$|^www/i;
const NON_BRAND_HOSTS = new Set(["youtube", "youtu", "instagram", "tiktok", "facebook", "twitter", "x", "bit", "linktr", "amazon", "amzn", "google", "apple", "spotify", "discord", "twitch", "patreon", "shopify", "linkedin", "t", "goo"]);

type SiteInfo = { origin: string; title: string | null; description: string | null };

const decodeEntities = (t: string) => t.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
function readMeta(html: string): { title: string | null; description: string | null } {
  const pick = (re: RegExp) => { const m = html.match(re); return m ? decodeEntities(m[1]).slice(0, 200) : null; };
  const title = pick(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i)
    || pick(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:site_name["']/i)
    || pick(/<title[^>]*>([^<]{1,200})<\/title>/i);
  const description = pick(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)
    || pick(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i)
    || pick(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  return { title, description };
}

async function reachable(host: string): Promise<SiteInfo | null> {
  for (const url of [`https://${host}`, `https://www.${host}`]) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 7000);
      const r = await fetch(url, { method: "GET", redirect: "follow", signal: ctl.signal, headers: { "user-agent": "Mozilla/5.0 (compatible; Sponsorprint/1.0)", accept: "text/html" } });
      clearTimeout(t);
      if (r.status < 400 || r.status === 403 || r.status === 429) {  // 403/429 = bot wall, site exists
        let meta = { title: null as string | null, description: null as string | null };
        if (r.status < 400) { try { meta = readMeta((await r.text()).slice(0, 200_000)); } catch { /* keep nulls */ } }
        // strip checkout./shop./us. style subdomains back to the brand root
        const u = new URL(r.url);
        const parts = u.hostname.replace(/^www\./, "").split(".");
        const root = parts.length > 2 && !/^(co|com|org|net)$/.test(parts[parts.length - 2]) ? parts.slice(-2).join(".") : parts.join(".");
        return { origin: `${u.protocol}//${root === u.hostname.replace(/^www\./, "") ? u.hostname : "www." + root}`, ...meta };
      }
    } catch { /* try next */ }
  }
  return null;
}

// Manual overrides: matched by domain first, then brand key.
async function findOverride(brand: { key: string; domain: string | null; website?: string | null }) {
  const keys = [brand.domain, brand.website ? new URL(brand.website).hostname.replace(/^www\./, "") : null, brand.key].filter(Boolean) as string[];
  const { data } = await sb.from("brand_overrides").select("*").in("match_key", keys.map((k) => k.toLowerCase()));
  if (!data?.length) return null;
  // domain match beats key match
  return data.find((o) => o.match_key !== brand.key) || data[0];
}

async function resolveBrandSite(brand: { id: string; key: string; name: string; domain: string | null; website?: string | null; website_locked?: boolean; name_locked?: boolean }) {
  const ov = await findOverride(brand);
  if (ov) {
    const patch: Record<string, unknown> = { site_checked_at: new Date().toISOString() };
    if (ov.is_junk != null) patch.is_junk = ov.is_junk;
    if (ov.website) { patch.website = ov.website; patch.site_status = "ok"; patch.domain = new URL(ov.website).hostname.replace(/^www\./, ""); patch.website_locked = true; }
    if (ov.display_name) { patch.name = ov.display_name; patch.name_locked = true; }
    if (ov.category) { patch.category = ov.category; patch.category_locked = true; patch.classified_at = new Date().toISOString(); patch.category_confidence = 1; }
    if (ov.website) { const info = await reachable(patch.domain as string); if (info) { patch.site_title = info.title; patch.site_description = info.description; } }
    await sb.from("brands").update(patch).eq("id", brand.id);
    log("override applied", brand.name, "->", ov.display_name || ov.category || ov.website);
    return;
  }
  // "(unknown - check post)" stands for posts whose brand nobody could read. It has no website, and must never take a name from one.
  if (/^\(unknown/.test(brand.name)) { await sb.from("brands").update({ site_status: "dead", site_checked_at: new Date().toISOString() }).eq("id", brand.id); return; }
  if (JUNK_NAME_RE.test(brand.key) || JUNK_NAME_RE.test(brand.name)) {
    await sb.from("brands").update({ is_junk: true, site_status: "dead", site_checked_at: new Date().toISOString() }).eq("id", brand.id);
    return;
  }
  const candidates: string[] = [];
  if (brand.website_locked && brand.website) candidates.push(new URL(brand.website).hostname.replace(/^www\./, ""));
  if (brand.domain) candidates.push(brand.domain.toLowerCase());
  const { data: ev } = await sb.from("partnerships").select("evidence").eq("brand_id", brand.id).limit(20);
  const keyStem = brand.key.slice(0, Math.min(6, brand.key.length));
  for (const e of ev || []) {
    const text = String(e.evidence || "");
    // partner-style hashtags and @mentions are the brand's own handle: #stanley1913partner -> stanley1913.com
    for (const m of text.matchAll(/#([a-z0-9_]+?)(?:partner|ambassador|crew|family|team|collab|sponsored)\b/gi)) {
      const stem = m[1].toLowerCase().replace(/_/g, "");
      if (stem.length >= 4 && stem.includes(keyStem) && !NON_BRAND_HOSTS.has(stem)) candidates.push(`${stem}.com`);
    }
    for (const m of text.matchAll(/@([a-z0-9_.]+)/gi)) {
      const stem = m[1].toLowerCase().replace(/[._]/g, "").replace(/(official|usa|us|uk|ca|global|hq|shop|store)$/, "");
      if (stem.length >= 4 && stem.includes(keyStem) && !NON_BRAND_HOSTS.has(stem)) candidates.push(`${stem}.com`);
    }
    // evidence URLs mentioning the brand
    for (const m of text.matchAll(/(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|co|io|org|net|ca|uk|us|shop|app))\b/gi)) {
      const host = m[1].toLowerCase();
      const root = host.split(".")[0];
      if (NON_BRAND_HOSTS.has(root)) continue;
      if (root.replace(/[^a-z0-9]/g, "").includes(keyStem)) candidates.push(host);
    }
  }
  candidates.push(`${brand.key}.com`);
  const first = brand.name.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ")[0];
  if (first && first.length >= 4 && first !== brand.key) candidates.push(`${first}.com`);

  // "<name>.com" is a guess. It used to be believed whenever anything answered: fellow.com is a domain seller,
  // shark.com is a golfer, bear.com is a bank, and the classifier then ruled those sponsors "not a company".
  const guesses = new Set([`${brand.key}.com`, first && first !== brand.key ? `${first}.com` : ""]);
  let info: SiteInfo | null = null, doubtful = false;
  for (const host of [...new Set(candidates)].slice(0, 6)) {
    const found = await reachable(host);
    if (!found) continue;
    if (guesses.has(host) && host !== brand.domain && !brand.website_locked && !siteFits(brand.name, host, found)) { doubtful = true; continue; }
    info = found; break;
  }
  const patch: Record<string, unknown> = {
    website: info?.origin ?? null, site_status: info ? "ok" : doubtful ? "unknown" : "dead", site_checked_at: new Date().toISOString(),
    site_title: info?.title ?? null, site_description: info?.description ?? null,
    domain: brand.domain || (info ? new URL(info.origin).hostname.replace(/^www\./, "") : null),
  };
  // og:site_name is the brand's own spelling ("Feastables", not "Fstbls")
  if (info?.title && !brand.name_locked && info.title.length <= 40 && !/[|:\-–—]/.test(info.title)) {
    const t = info.title.replace(/\s*[»«|·].*$/, "").replace(/\s*(Limited|Ltd\.?|Inc\.?|LLC|Ventures|Corp\.?|Co\.)(,|\s|$).*$/, "").replace(/\b(official|site|store|shop|home)\b/gi, "").replace(/[,:]+$/, "").trim();
    const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (t && (norm(t).includes(brand.key.slice(0, 4)) || brand.key.includes(norm(t).slice(0, 4)))) patch.name = t;
  }
  await sb.from("brands").update(patch).eq("id", brand.id);
}

// Idle-time backfill: check a few unverified brands per tick.
async function checkBrandSites(limit = 4) {
  const cols = "id,key,name,domain,website,website_locked,name_locked";
  const { data } = await sb.from("brands").select(cols).is("site_checked_at", null).order("deal_count", { ascending: false }).limit(limit);
  for (const b of data || []) await checkSite(b);
  return (data || []).length;
}
async function checkSite(b: any) {
  try { await resolveBrandSite(b); } catch (e: any) { log("site check failed", b.name, e?.message); await sb.from("brands").update({ site_checked_at: new Date().toISOString() }).eq("id", b.id); }
}

/** "No website" used to be for good. A sponsor whose site did not answer that day is looked up again after a month: one at a time and beside
 *  the scans, because hundreds are due at once at first and a site that never answers must not keep a print waiting. */
let retryingSite = false;
async function retryDeadSite() {
  if (retryingSite) return; retryingSite = true;
  try {
    const { data } = await sb.from("brands").select("id,key,name,domain,website,website_locked,name_locked").eq("site_status", "dead").eq("is_junk", false).gt("deal_count", 0).not("name", "like", "(%").lt("site_checked_at", new Date(Date.now() - 30 * 864e5).toISOString()).order("deal_count", { ascending: false }).limit(1);
    if (data?.[0]) await checkSite(data[0]);
  } catch (e: any) { log("site retry failed", e?.message); } finally { retryingSite = false; }
}

import { runResearch } from "./research";
import { explainCreatorDeals, insightsBackfill } from "./insights";
import { runNeighborhoods } from "./neighborhood";
import { runBrandScans } from "./brandscan";
import { discover } from "./discover";
import { runScout } from "./scout";
import { readCovers } from "./covers";
import { readHooks, hooksBackfill } from "./hooks";
import { noteModelError } from "./spend";
import { brandWatch } from "./brandwatch";
import { syncTrackers } from "./tracker";
import { syncProjectSheets } from "./projectsheets";
import { watchInboxes } from "./inbox";
import { syncOwnedInsights } from "./ownedinsights";
import { refreshRoster } from "./rosterrefresh";
import { houseIgToken } from "./neighborhood";
import { announceSignups } from "./signups";
import { heartbeat, alert, nightly, alertOnce } from "./observe";
import { runSalesNavEnrich } from "./salesnav";
import { runTitleLabs } from "./titlelab";
import { runTitleSearches } from "./titlesearch";
import { runTranscripts } from "./transcripts";
import { runCrm } from "./crm/index";

let lastNightly = "";
let lastReap = 0;
let neighborhoodBusy = false;
let lastDiscover = 0;
let lastScout = 0, scoutBusy = false;
let lastBrandWatch = 0;
let lastHooksBackfill = 0;
let hooksEvery = 5 * 60e3;   // drops to every 30 min while there is nothing to backfill
let lastTracker = 0;
let lastInbox = 0;
let lastOwned = 0;
let lastRoster = 0;
let lastClassify = 0;
let classifyBusy = false;
let lastSalesNav = 0;
let salesNavBusy = false;
let titleLabBusy = false;
let titleSearchBusy = false;
let transcriptsBusy = false, lastTranscripts = 0;
let lastBrandIntel = 0;
let lastBeat = 0, lastSide = 0, lastSignups = 0, lastIdleWork = 0, lastSiteRetry = 0, idleTicks = 0;
let lastCrm = 0;
const SIDE_MS = 4000;
async function tick() {
  // Housekeeping polls are throttled: the old 1.5 s loop ran ~8 REST calls per tick (~350K requests a day) while idle.
  const now = Date.now();
  if (now - lastBeat > 30e3) { lastBeat = now; try { await heartbeat(sb, { worker: WORKER_ID, inFlight, concurrency: CONCURRENCY }); } catch { /* ignore */ } }
  const sideDue = now - lastSide > SIDE_MS; if (sideDue) lastSide = now;
  const today = new Date().toISOString().slice(0, 10);
  if (lastNightly !== today && new Date().getUTCHours() >= 8) { lastNightly = today; nightly(sb).catch((e) => alert(sb, "nightly failed", { error: String(e?.message || e) })); }
  if (Date.now() - lastReap > 5 * 60000) { lastReap = Date.now(); sb.rpc("requeue_stuck_jobs").then(({ data }) => { if (data) log("requeued stuck jobs:", data); }); }

  // Brand and creator classification runs every two minutes regardless of load; the
  // old "only when idle" rule starved it once discovery kept the worker busy.
  if (!classifyBusy && Date.now() - lastClassify > 120e3) { lastClassify = Date.now(); classifyBusy = true; classifyBackfill(sb).catch((e: any) => log("classify failed", e?.message)).finally(() => { classifyBusy = false; }); }
  if (now - lastSignups > 30e3) { lastSignups = now; announceSignups(sb).catch(() => {}); }
  // Sales Nav enrichment: Hunter only, no model spend, budgeted per day inside runSalesNavEnrich.
  if (!salesNavBusy && Date.now() - lastSalesNav > 45e3) { lastSalesNav = Date.now(); salesNavBusy = true; runSalesNavEnrich(sb).catch((e: any) => log("salesnav enrich failed", e?.message)).finally(() => { salesNavBusy = false; }); }
  if (Date.now() - lastTracker > 15 * 60e3) { lastTracker = Date.now(); syncTrackers(sb).catch((e: any) => log("tracker sync failed", e?.message)); syncProjectSheets(sb).catch((e: any) => log("project sheet sync failed", e?.message)); }
  if (Date.now() - lastRoster > 3600e3 && inFlight === 0) { lastRoster = Date.now(); refreshRoster(sb).catch((e: any) => log("roster refresh failed", e?.message)); }
  if (Date.now() - lastOwned > 3600e3) { lastOwned = Date.now(); syncOwnedInsights(sb).catch((e: any) => log("owned insights failed", e?.message)); }
  if (Date.now() - lastInbox > 3600e3) { lastInbox = Date.now(); watchInboxes(sb).catch((e: any) => log("inbox watch failed", e?.message)); }
  // Hooks backfill: prints from before the race fix show "Not checked yet"; a few creators every 5 minutes when the worker is idle
  if (Date.now() - lastHooksBackfill > hooksEvery && inFlight === 0) { lastHooksBackfill = Date.now(); hooksBackfill(sb, () => houseIgToken(sb)).then((n) => { hooksEvery = n ? 5 * 60e3 : 30 * 60e3; }).catch((e: any) => log("hooks backfill failed", e?.message)); }
  // Brand watch: an hourly batch when the Instagram pool has room and no user prints are waiting
  if (Date.now() - lastBrandWatch > 3600e3 && inFlight === 0) { lastBrandWatch = Date.now(); brandWatch(sb, () => houseIgToken(sb)).catch((e: any) => log("brand watch failed", e?.message)); }
  // Discovery runs hourly (budgeted per platform inside discover()).
  if (Date.now() - lastDiscover > 3600e3) { lastDiscover = Date.now(); discover(sb).catch((e: any) => log("discover failed", e?.message)); }
  // Scout: one lane search every 20 minutes (YouTube quota only, capped per day inside), plus sponsor counts for landed prints.
  if (!scoutBusy && Date.now() - lastScout > 20 * 60e3) { lastScout = Date.now(); scoutBusy = true; runScout(sb, YT_API_KEY, ytBudgetLeft, ytBudgetSpend).catch((e: any) => log("scout failed", e?.message)).finally(() => { scoutBusy = false; }); }
  // Brand bookings + stats (brand pages, the brand finder, "rebooking now") are rebuilt every 30 minutes,
  // apart from the per-print wall refresh so that one stays fast.
  if (now - lastBrandIntel > 30 * 60e3) { lastBrandIntel = now; (async () => { const a = await sb.rpc("refresh_brand_bookings"); const b = a.error ? a : await sb.rpc("refresh_brand_stats"); if (a.error || b.error) log("brand intel refresh failed", (a.error || b.error)?.message); })(); }
  // Title Labs: someone clicked "read the titles" and is waiting; ~6 YouTube units + one Haiku call each.
  if (sideDue && !titleLabBusy) { titleLabBusy = true; runTitleLabs(sb, YT_API_KEY, ytBudgetSpend, 2).catch((e: any) => log("title lab failed", e?.message)).finally(() => { titleLabBusy = false; }); }
  // Title Searches: a topic prompt -> ranked titles across YouTube; ~450 units each, capped per day inside.
  if (sideDue && !titleSearchBusy) { titleSearchBusy = true; runTitleSearches(sb, YT_API_KEY, ytBudgetLeft, ytBudgetSpend).catch((e: any) => log("title search failed", e?.message)).finally(() => { titleSearchBusy = false; }); }
  // Full transcripts: every reel of a requested creator, whole audio. Speech-to-text only, no model spend; one job at a time.
  if (!transcriptsBusy && Date.now() - lastTranscripts > 20e3) { lastTranscripts = Date.now(); transcriptsBusy = true; runTranscripts(sb, () => houseIgToken(sb)).catch((e: any) => log("transcripts failed", e?.message)).finally(() => { transcriptsBusy = false; }); }
  // CRM: trackers, mailbox, live posts and nudges for the house team. It keeps its own clocks and never overlaps itself.
  if (now - lastCrm > 60e3) { lastCrm = now; runCrm(sb).catch((e: any) => log("crm failed", e?.message)); }
  // Neighborhood finds run alongside scans (they're short and users are watching).
  if (sideDue && !neighborhoodBusy) { neighborhoodBusy = true; runNeighborhoods(sb, 3).then(() => runBrandScans(sb, 1)).catch(() => {}).finally(() => { neighborhoodBusy = false; }); }

  // Claim up to (CONCURRENCY - inFlight) jobs atomically and run them in parallel.
  const room = CONCURRENCY - inFlight;
  if (room <= 0) return;
  const { data: jobs, error: pollErr } = await sb.rpc("claim_scan_jobs", { p_limit: room, p_worker: WORKER_ID });
  if (pollErr) { log("claim failed:", pollErr.message, "(check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)"); return; }
  if (!jobs?.length) {
    idleTicks++;
    if (now - lastSiteRetry > 10e3) { lastSiteRetry = now; void retryDeadSite(); }      // on its own clock: the backlog below never empties while the model has no credit
    // idle backlog: keep chewing while there is work, check again every 10 s once it's empty
    if (inFlight === 0 && now - lastIdleWork > 10e3) {
      const did = (await runResearch(sb)) || (await checkBrandSites()) || (await insightsBackfill(sb)) || (await classifyBackfill(sb));
      if (!did) lastIdleWork = now;
    }
    return;
  }
  idleTicks = 0;
  for (const job of jobs) { inFlight++; runOne(job).finally(() => { inFlight--; }); }
}

/** The stored creator a job is about: by handle, or by the platform's own id (most YouTube jobs carry the channel id). */
async function creatorFor(platform: string, handle: string): Promise<string | null> {
  const h = String(handle || "").trim().replace(/^@/, ""); if (!h) return null;
  const { data: a } = await sb.from("creators").select("id").eq("platform", platform).ilike("handle", h.replace(/[%_\\]/g, "\\$&")).limit(1);
  if (a?.[0]) return a[0].id;
  const { data: b } = await sb.from("creators").select("id").eq("platform", platform).eq("external_id", h).limit(1);
  return b?.[0]?.id ?? null;
}

async function runOne(job: any) {
  try {
    await runJob(job);
  } catch (e: any) {
    const waitMin = e?.wait as number | undefined;
    const ageDays = (Date.now() - new Date(job.created_at).getTime()) / 864e5;
    if (waitMin && ageDays < 4) {
      // pacing / cooldown: put it back without spending an attempt (claim_scan_jobs adds one each time)
      await sb.from("scan_jobs").update({ status: "rate_limited", error: e.message, attempts: Math.max(0, (job.attempts ?? 1) - 1), run_after: new Date(Date.now() + waitMin * 60000).toISOString() }).eq("id", job.id);
      log(`waiting ${job.handle} ${Math.round(waitMin)}m: ${e.message}`);
      return;
    }
    const retryMin = e?.retry as number | undefined;
    if (retryMin && job.attempts < 6) {
      await sb.from("scan_jobs").update({ status: "rate_limited", error: e.message, run_after: new Date(Date.now() + retryMin * 60000).toISOString() }).eq("id", job.id);
      log(`deferred ${job.handle}: ${e.message}`);
    } else {
      // Keep whose scan failed, so the print can say its latest re-read did not go through.
      const whose = await creatorFor(job.platform, job.handle);
      await sb.from("scan_jobs").update({ status: "failed", error: String(e?.message || e).substring(0, 500), finished_at: new Date().toISOString(), ...(whose ? { creator_id: whose } : {}) }).eq("id", job.id);
      // refund the credit on hard failure
      if (job.user_id) await sb.rpc("grant_credits", { p_user: job.user_id, p_kind: "scan", p_n: 1, p_reason: "refund:" + job.id });
      log(`failed ${job.handle}: ${e?.message}`);
      await alert(sb, `scan failed: @${job.handle}`, { platform: job.platform, error: String(e?.message || e).slice(0, 300), attempts: job.attempts });
    }
  }
}

log("worker up; polling every", POLL_MS, "ms");
(async function loop() {
  if (noDictionary) await alert(sb, "The new detectors are switched on but their dictionary did not load, so the old ones are running", { package: "wordlist-english" }).catch(() => {});
  for (;;) {
    try { await tick(); } catch (e: any) { log("tick error", e); await alert(sb, "tick error", { error: String(e?.message || e).slice(0, 300) }).catch(() => {}); }
    // a print someone just requested is picked up within 1.5 s while the worker is busy, ~3 s when it's been idle
    await new Promise((r) => setTimeout(r, inFlight > 0 || idleTicks < 20 ? POLL_MS : POLL_MS * 2));
  }
})();
