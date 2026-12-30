// End-to-end scans: fetch a creator's content, run detection, return
// normalized rows. No storage here; the worker persists.

import { detectYouTube, buildSelfRefKeys } from "./youtube";
import { detectYouTubeV2 } from "./youtube-v2";
import { detectInstagram } from "./instagram";
import { detectInstagramV2, type DetectContext } from "./instagram-v2";
import { nameKey } from "./brand-names";
import { relationshipOf, type Relationship } from "./relationship";
import { shortcodeOf, type LabelledPost } from "./branded-content";
import { reachedAll, type Coverage } from "./coverage";
import { resolveChannel, listVideos, getVideos, type QuotaMeter, type YtChannel, type YtVideo } from "./youtube-client";
import { fetchIgCreator, type IgPost, type IgToken, type IgProfile } from "./instagram-client";

export type Platform = "youtube" | "instagram";

export interface PartnershipRow {
  platform: Platform;
  brand: string;
  /** Instagram handle of the brand, when the caption @mentions it or tags #BrandPartner. */
  brandHandle?: string | null;
  confidenceScore: number;
  confidenceLabel: "High" | "Medium" | "Low";
  signalType: string;
  evidence: string;
  isMassSponsor: boolean;
  contentId: string;
  contentTitle: string;
  contentUrl: string;
  publishedAt: string;
  views: number;          // views on YT, likes on IG
  thumbnail: string;
  /** What kind of relationship the evidence supports. Kept apart from confidence. Second detector only. */
  relationship?: Relationship;
  /** A person should look: commercial for certain, brand or kind of deal not. Second detector only. */
  review?: boolean;
  /** Where the brand came from: "label", "flag", "partner_tag", "handle", "phrase_paid"… Second detector only. */
  sources?: string[];
}

/** v1: the detector in production. v2: the second one. shadow: v1 is stored, v2 runs beside it and only the differences are kept. */
export type DetectorMode = "v1" | "v2" | "shadow";
export interface ShadowDiff { contentId: string; url: string; title: string; before: string[]; after: string[] }
/** The text that was read, kept so detection can be run again without fetching. Instagram only. */
export interface ReadItem { contentId: string; url: string; publishedAt: string; text: string; kind: string; metric: number }

export interface ScanResult {
  platform: Platform;
  creator: {
    externalId: string;
    handle: string;
    displayName: string;
    followers: number;
    avatar: string;
    bio: string;
  };
  itemsChecked: number;
  rows: PartnershipRow[];
  quotaUnits: number;
  /** Instagram only: accounts this creator @mentions in captions (collabs, friends), with counts. */
  mentions?: { handle: string; count: number }[];
  /** Top posts in the window by the platform's main metric, plus a format/hook read. */
  performance?: Performance;
  /** How much was read and why reading stopped. */
  coverage?: Coverage;
  /** Content ids read in this scan. A stored row for one of these that was not found again is out of date. */
  readIds?: string[];
  items?: ReadItem[];
  shadow?: ShadowDiff[];
  /** Instagram's request limit ended a long read early. What was read is here; the login needs a rest. */
  limited?: { message: string; appWide: boolean };
}
export interface TopPost { title: string; url: string; published_at: string; metric: number; metric_label: string; kind: string; hook: string; sponsored: boolean; cover?: string | null; on_screen?: string | null; video?: string | null; spoken?: string | null; on_video?: string | null; audio?: "voice" | "music" | "silent" | "unread" | null; lyrics?: string | null }
export interface Opener { key: string; label: string; count: number; avg: number; mult: number | null; examples: string[]; /** up to three posts that open this way, newest first */ urls?: string[] }
/** An ordinary recent post: not sponsored, not a giveaway. Something a person could mention in a first email. */
export interface RecentPost { hook: string; url: string; published_at: string; kind: string; metric: number }
export interface Performance { top: TopPost[]; median: number; metric_label: string; formats: { kind: string; count: number; avg: number }[]; hooks: { hook: string; count: number; avg: number }[]; openers: Opener[]; window_days: number; items: number; recent?: RecentPost[] }

// A one-line "hook": the first clause of a caption/title, trimmed to something a manager can quote.
export const hookOf = (t: string) => { const first = String(t || "").split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) || ""; return first.replace(/\s+/g, " ").split(/(?<=[.!?])\s|\s\|\s/)[0].trim().slice(0, 90); };
export const hookShape = (t: string) => {
  const h = hookOf(t).toLowerCase();
  if (/^how to|^how i/.test(h)) return "How to";
  if (/nobody (told|tells)|no one (told|tells)/.test(h)) return "Nobody told me";
  if (/things i wish|wish i knew/.test(h)) return "Things I wish I knew";
  if (/^if (your|you)/.test(h)) return "If your…";
  if (/^\d+ (things|ways|tips|reasons)/.test(h)) return "Listicle";
  if (/^pov|^when /.test(h)) return "POV / When";
  if (/\?$/.test(h)) return "Question";
  if (/^i |^we /.test(h)) return "First person";
  return "Other";
};
/** The opening in the creator's own words, reduced to a comparable key: first N words, lowercased,
 *  emoji and punctuation stripped, numbers collapsed to '#'. "I gave my 4 year old $10" and
 *  "I gave my 4 year old $15" share a key; "How to Swaddle" and "How to Hold" do not. */
export function openerKey(line: string, words = 3): string {
  return String(line || "").toLowerCase().replace(/https?:\/\/\S+/g, " ").replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\d+([.,]\d+)?/g, "#").replace(/\s+/g, " ").trim().split(" ").filter(Boolean).slice(0, words).join(" ");
}

/** Openings that repeat, grouped by their own first words rather than a fixed template. Each group is
 *  labelled with its most common literal line and measured against the creator's median. */
export function groupOpeners(rows: { line: string; metric: number; url?: string; published_at?: string }[], median: number, minCount = 2, words = 3): Opener[] {
  const m = new Map<string, { count: number; sum: number; lines: Map<string, number>; posts: { url: string; at: string }[] }>();
  for (const r of rows) {
    const k = openerKey(r.line, words); if (k.split(" ").length < 2) continue;
    const e = m.get(k) || m.set(k, { count: 0, sum: 0, lines: new Map(), posts: [] }).get(k)!;
    e.count++; e.sum += r.metric; if (r.url) e.posts.push({ url: r.url, at: String(r.published_at || "") });
    const lit = String(r.line || "").replace(/\s+/g, " ").trim().slice(0, 90); e.lines.set(lit, (e.lines.get(lit) || 0) + 1);
  }
  return [...m.entries()].filter(([, v]) => v.count >= minCount).map(([key, v]) => {
    const ranked = [...v.lines.entries()].sort((a, b) => b[1] - a[1]);
    const avg = Math.round(v.sum / v.count);
    return { key, label: ranked[0][0], count: v.count, avg, mult: median >= 100 ? +(avg / median).toFixed(1) : null, examples: ranked.slice(0, 4).map(([l]) => l), ...(v.posts.length ? { urls: v.posts.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3).map((x) => x.url) } : {}) };
  }).sort((a, b) => (b.mult ?? 0) - (a.mult ?? 0) || b.avg - a.avg).slice(0, 12);
}

/** Captions that are promotion rather than the creator's everyday content. */
export const PROMO = /give\s?-?away|#ad\b|#sponsored|partner\b|% off|\bsale\b|\bcode\b|link in bio|comment .{0,12} for (the )?links?/i;

function summarizePerformance(items: { title: string; url: string; published_at: string; metric: number; kind: string; sponsored: boolean; cover?: string | null; video?: string | null }[], metric_label: string, windowDays: number): Performance {
  const sorted = [...items].sort((a, b) => b.metric - a.metric);
  const vals = sorted.map((i) => i.metric).sort((a, b) => a - b);
  const median = vals.length ? vals[Math.floor(vals.length / 2)] : 0;
  const by = (key: (i: typeof items[number]) => string) => { const m = new Map<string, { count: number; sum: number }>(); for (const i of items) { const k = key(i); const e = m.get(k) || m.set(k, { count: 0, sum: 0 }).get(k)!; e.count++; e.sum += i.metric; } return [...m.entries()].map(([k, v]) => ({ k, count: v.count, avg: Math.round(v.sum / v.count) })).sort((a, b) => b.avg - a.avg); };
  return {
    top: sorted.slice(0, 10).map((i) => ({ ...i, metric_label, hook: hookOf(i.title) })),
    median, metric_label, window_days: windowDays, items: items.length,
    formats: by((i) => i.kind).map((x) => ({ kind: x.k, count: x.count, avg: x.avg })),
    hooks: by((i) => hookShape(i.title)).filter((x) => x.count >= 2 && x.k !== "Other").map((x) => ({ hook: x.k, count: x.count, avg: x.avg })),
    openers: groupOpeners(items.map((i) => ({ line: hookOf(i.title), metric: i.metric, url: i.url, published_at: i.published_at })), median),
    recent: [...items].filter((i) => !i.sponsored && !PROMO.test(i.title) && hookOf(i.title).length >= 8).sort((a, b) => String(b.published_at).localeCompare(String(a.published_at))).slice(0, 5).map((i) => ({ hook: hookOf(i.title), url: i.url, published_at: i.published_at, kind: i.kind, metric: i.metric })),
  };
}

export interface YtScanOptions { lookbackDays?: number; maxVideos?: number; detector?: DetectorMode }

type Bare = Omit<PartnershipRow, "platform" | "contentId" | "contentTitle" | "contentUrl" | "publishedAt" | "views" | "thumbnail">;
const visible = (rows: Bare[]) => rows.filter((r) => r.confidenceLabel !== "Low" && !/ \(\?\)$/.test(r.brand)).map((r) => r.brand.toLowerCase()).sort();
const describe = (rows: Bare[]) => rows.filter((r) => r.confidenceLabel !== "Low").map((r) => `${r.brand} [${r.confidenceLabel}] ${r.signalType}`);
function diff(shadow: ShadowDiff[], at: { contentId: string; url: string; title: string }, before: Bare[], after: Bare[]) {
  if (visible(before).join("|") !== visible(after).join("|") || before.filter((r) => r.confidenceLabel !== "Low").length !== after.filter((r) => r.confidenceLabel !== "Low").length) shadow.push({ ...at, before: describe(before), after: describe(after) });
}
const dates = (xs: string[]) => { const d = xs.filter(Boolean).sort(); return { oldest: d[0] || null, newest: d[d.length - 1] || null }; };

const ytV1 = (v: YtVideo, selfKeys: Record<string, boolean>): Bare[] => detectYouTube({ title: v.title, description: v.description, tags: v.tags }, selfKeys)
  .map((d) => ({ brand: d.brand, confidenceScore: d.confidenceScore, confidenceLabel: d.confidenceLabel, signalType: d.signals, evidence: d.evidence, isMassSponsor: d.isMassSponsor }));
const ytV2 = (v: YtVideo, selfKeys: Record<string, boolean>): Bare[] => detectYouTubeV2({ title: v.title, description: v.description, tags: v.tags, paidFlag: v.paidFlag, channelTitle: v.channelTitle }, selfKeys)
  .map((d) => ({ brand: d.brand, confidenceScore: d.confidenceScore, confidenceLabel: d.confidenceLabel, signalType: d.signals, evidence: d.evidence, isMassSponsor: d.isMassSponsor, relationship: d.relationship, review: d.review, sources: d.sources }));

export async function scanYouTube(apiKey: string, handleOrId: string, opts: YtScanOptions = {}): Promise<ScanResult> {
  const meter: QuotaMeter = { units: 0 };
  const channel: YtChannel | null = await resolveChannel(apiKey, handleOrId, meter);
  if (!channel) throw new Error(`Channel not found: ${handleOrId}`);
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - (opts.lookbackDays ?? 730));
  const mode = opts.detector ?? "v1";
  const listed = await listVideos(apiKey, channel.uploadsPlaylist, cutoff, meter);
  const ids = opts.maxVideos ? listed.ids.slice(0, opts.maxVideos) : listed.ids;
  const videos = await getVideos(apiKey, ids, meter, { paidFlag: mode !== "v1" });
  const selfKeys = buildSelfRefKeys(channel.title, channel.handle);
  const rows: PartnershipRow[] = [], shadow: ShadowDiff[] = [];
  for (const v of videos) {
    const url = `https://www.youtube.com/watch?v=${v.id}`;
    const found = mode === "v2" ? ytV2(v, selfKeys) : ytV1(v, selfKeys);
    if (mode === "shadow") diff(shadow, { contentId: v.id, url, title: v.title }, found, ytV2(v, selfKeys));
    for (const d of found) rows.push({ platform: "youtube", ...d, contentId: v.id, contentTitle: v.title, contentUrl: url, publishedAt: v.publishedAt, views: v.views, thumbnail: v.thumbnail });
  }
  dropBoilerplate(rows, videos.length);
  const sponsoredIds = new Set(rows.map((r) => r.contentId));
  const ytPerf = summarizePerformance(videos.map((v) => ({ title: v.title, url: `https://www.youtube.com/watch?v=${v.id}`, published_at: v.publishedAt, metric: v.views, kind: v.durationSeconds && v.durationSeconds <= 75 ? "short" : "video", sponsored: sponsoredIds.has(v.id), cover: v.thumbnail || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` })), "views", opts.lookbackDays ?? 730);
  rows.sort((a, b) => b.confidenceScore - a.confidenceScore);
  return {
    platform: "youtube",
    creator: { externalId: channel.id, handle: channel.handle.replace(/^@/, ""), displayName: channel.title,
      followers: channel.subs, avatar: channel.thumbnail, bio: channel.description },
    itemsChecked: videos.length, rows, quotaUnits: meter.units, performance: ytPerf,
    coverage: {
      platform: "youtube", detector: mode === "v2" ? "v2" : "v1", read: videos.length, total: null, ...dates(videos.map((v) => v.publishedAt)),
      stopped: ids.length < listed.ids.length ? "quick" : listed.stopped, window_days: opts.lookbackDays ?? 730,
      sources: mode === "v2" ? ["text", "youtube_flag"] : ["text"], at: new Date().toISOString(),
    },
    readIds: videos.map((v) => v.id),
    ...(mode === "shadow" ? { shadow } : {}),
  };
}

export interface IgScanOptions {
  detector?: DetectorMode;
  /** What the second detector knows besides the caption: creator handles we track, brand handles on file. */
  context?: DetectContext;
  /** Posts Meta's paid-partnership library lists for this creator. Leave out when that source was not read. */
  labels?: LabelledPost[];
  /** A short background scan, limited on purpose. */
  quick?: boolean;
}

export async function scanInstagram(token: IgToken, username: string, maxPosts = 250, opts: IgScanOptions = {}): Promise<ScanResult> {
  const mode = opts.detector ?? "v1";
  const { profile, posts, reachedEnd, limited } = await fetchIgCreator(token, username, maxPosts);
  const rows: PartnershipRow[] = [], shadow: ShadowDiff[] = [];
  // brand handle: an @mention or #XPartner tag whose letters match the brand name
  const norm = nameKey;
  const handleFor = (caption: string, brand: string, own: string): string | null => {
    const b = norm(brand.replace(/\s*\(\?\)$/, "")); if (b.length < 3) return null;
    const cands = new Set<string>();
    for (const m of String(caption || "").matchAll(/@([a-z0-9_.]{2,30})/gi)) cands.add(m[1].replace(/\.$/, ""));
    for (const m of String(caption || "").matchAll(/#([a-z0-9_]{3,40})partner\b/gi)) cands.add(m[1]);
    for (const h of cands) { const n = norm(h).replace(/(official|us|usa|uk|global|hq|shop|store|co)$/, ""); if (!n || n === norm(own)) continue; if (n === b || n.startsWith(b) || b.startsWith(n) || (n.length >= 5 && b.includes(n))) return h.toLowerCase(); }
    return null;
  };
  const labels = new Map<string, LabelledPost>();
  const own = profile.username.toLowerCase();
  for (const l of opts.labels || []) if (l.shortcode && l.partners.length && (l.creator.handle === null || l.creator.handle === own)) labels.set(l.shortcode, l);   // the library also returns posts where this account was the brand
  const partnersOf = (l?: LabelledPost) => (l ? l.partners.map((x) => x.handle || x.name).filter(Boolean) : []);
  const v1 = (p: IgPost): Bare[] => detectInstagram(p.caption, profile.username).map((f) => ({ brand: f.brand, brandHandle: handleFor(p.caption, f.brand, profile.username), confidenceScore: f.score, confidenceLabel: f.label, signalType: f.type, evidence: f.evidence, isMassSponsor: f.isMassSponsor }));
  const v2 = (caption: string, partners: string[]): Bare[] => detectInstagramV2(caption, profile.username, { ownName: profile.name, ...opts.context, ...(partners.length ? { labelPartners: partners } : {}) }).map((f) => ({ brand: f.brand, brandHandle: f.handle, confidenceScore: f.score, confidenceLabel: f.label, signalType: f.type, evidence: f.evidence, isMassSponsor: f.isMassSponsor, relationship: f.relationship, review: f.review, sources: f.sources }));
  const matched = new Set<string>();
  for (const p of posts) {
    const code = shortcodeOf(p.permalink), l = code ? labels.get(code) : undefined; if (l && code) matched.add(code);
    const title = (p.caption || "").substring(0, 80).replace(/\s+/g, " ");
    const found = mode === "v2" ? v2(p.caption, partnersOf(l)) : v1(p);
    if (mode === "shadow") diff(shadow, { contentId: p.id, url: p.permalink, title }, found, v2(p.caption, partnersOf(l)));
    for (const f of found) rows.push({ platform: "instagram", ...f, contentId: p.id, contentTitle: title, contentUrl: p.permalink, publishedAt: p.timestamp, views: p.likes, thumbnail: "" });
  }
  // Labelled posts older than the ones read (or that Instagram no longer lists): Meta's record is enough on its own.
  // Not after a quick scan: it reads fewer posts, so posts an earlier full scan stored would come back a second time.
  if (mode === "v2" && !opts.quick) for (const [code, l] of labels) if (!matched.has(code)) for (const f of v2("", partnersOf(l))) rows.push({ platform: "instagram", ...f, contentId: `label:${code}`, contentTitle: "Post with Instagram's paid-partnership label", contentUrl: l.url, publishedAt: l.at, views: 0, thumbnail: "" });
  rows.sort((a, b) => b.confidenceScore - a.confidenceScore);
  // @mentions that aren't the creator or a detected sponsor: the free "who do they collab with" signal
  const brandKeys = new Set(rows.map((r) => nameKey(r.brand)));
  const counts = new Map<string, number>();
  for (const p of posts) for (const m of String(p.caption || "").matchAll(/(^|[^\w@])@([a-z0-9_.]{2,30})/gi)) {
    const h = m[2].toLowerCase().replace(/\.$/, "");
    if (h === profile.username.toLowerCase() || brandKeys.has(h.replace(/[^a-z0-9]/g, ""))) continue;
    counts.set(h, (counts.get(h) || 0) + 1);
  }
  const mentions = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([handle, count]) => ({ handle, count }));
  const sponsoredPosts = new Set(rows.map((r) => r.contentId));
  const igPerf = summarizePerformance(posts.map((p) => ({ title: String(p.caption || "").slice(0, 200), url: p.permalink, published_at: p.timestamp, metric: p.likes + p.comments * 3, kind: p.mediaType === "VIDEO" ? "reel" : p.mediaType === "CAROUSEL_ALBUM" ? "carousel" : "post", sponsored: sponsoredPosts.has(p.id), cover: p.cover || null, video: p.video || null })), "engagement", 365);
  return {
    platform: "instagram",
    creator: profileToCreator(profile),
    itemsChecked: posts.length, rows, quotaUnits: Math.ceil(posts.length / 50) || 1, mentions, performance: igPerf,
    coverage: {
      platform: "instagram", detector: mode === "v2" ? "v2" : "v1", read: posts.length, total: profile.mediaCount || null, ...dates(posts.map((p) => p.timestamp)),
      stopped: reachedEnd ? (reachedAll(posts.length, profile.mediaCount) ? "end" : "unknown") : opts.quick ? "quick" : "post_limit", window_days: null,
      sources: mode === "v2" && opts.labels ? ["text", "instagram_label"] : ["text"], at: new Date().toISOString(),
    },
    readIds: [...posts.map((p) => p.id), ...[...matched].map((code) => `label:${code}`)],       // a post once known only by its label is now read in full
    items: posts.map((p) => ({ contentId: p.id, url: p.permalink, publishedAt: p.timestamp, text: p.caption, kind: p.mediaType, metric: p.likes })),
    ...(mode === "shadow" ? { shadow } : {}), ...(limited ? { limited: { message: limited.message, appWide: limited.appWide } } : {}),
  };
}

/** The relationship of any row, including ones stored before the field existed. */
export const relationshipFor = (r: Pick<PartnershipRow, "relationship" | "signalType" | "evidence" | "confidenceScore">): Relationship => r.relationship ?? relationshipOf(r.signalType, r.evidence, r.confidenceScore);

function profileToCreator(p: IgProfile) {
  return { externalId: p.id || p.username, handle: p.username, displayName: p.name || p.username,
    followers: p.followers, avatar: p.profilePicture, bio: p.biography };
}

/**
 * Roll partnership rows up into the brand wall: one card per brand with
 * deal count, first/last seen, best evidence, and the repeat-partner flag
 * (2+ verified deals 30+ days apart, same rule as Rebook Radar).
 */
export interface BrandCard {
  brand: string;
  deals: number;
  platforms: Platform[];
  bestLabel: "High" | "Medium" | "Low";
  bestScore: number;
  firstSeen: string;
  lastSeen: string;
  repeatPartner: boolean;
  isMassSponsor: boolean;
  evidence: string;
  contentUrl: string;
}

export function buildBrandWall(rows: PartnershipRow[], minLabel: "High" | "Medium" | "Low" = "Medium"): BrandCard[] {
  const rank = { High: 3, Medium: 2, Low: 1 };
  const byBrand = new Map<string, BrandCard & { dates: string[] }>();
  for (const r of rows) {
    if (rank[r.confidenceLabel] < rank[minLabel]) continue;
    const key = r.brand.toLowerCase();
    let c = byBrand.get(key);
    if (!c) {
      c = { brand: r.brand, deals: 0, platforms: [], bestLabel: r.confidenceLabel, bestScore: r.confidenceScore,
        firstSeen: r.publishedAt, lastSeen: r.publishedAt, repeatPartner: false, isMassSponsor: r.isMassSponsor,
        evidence: r.evidence, contentUrl: r.contentUrl, dates: [] };
      byBrand.set(key, c);
    }
    c.deals++;
    if (!c.platforms.includes(r.platform)) c.platforms.push(r.platform);
    if (r.confidenceScore > c.bestScore) { c.bestScore = r.confidenceScore; c.bestLabel = r.confidenceLabel; c.evidence = r.evidence; c.contentUrl = r.contentUrl; }
    if (r.publishedAt && (!c.firstSeen || r.publishedAt < c.firstSeen)) c.firstSeen = r.publishedAt;
    if (r.publishedAt && r.publishedAt > c.lastSeen) c.lastSeen = r.publishedAt;
    if (r.publishedAt && rank[r.confidenceLabel] >= 2) c.dates.push(r.publishedAt);
  }
  const out: BrandCard[] = [];
  for (const c of byBrand.values()) {
    const ds = c.dates.map((d) => new Date(d).getTime()).filter((n) => !isNaN(n)).sort();
    c.repeatPartner = ds.length >= 2 && ds[ds.length - 1] - ds[0] >= 30 * 86400000;
    const { dates, ...card } = c;
    out.push(card);
  }
  out.sort((a, b) => b.deals - a.deals || b.bestScore - a.bestScore || (b.lastSeen > a.lastSeen ? 1 : -1));
  return out;
}

// A "brand" that shows up in most of a creator's videos is description
// boilerplate (their agency link, music library credit, own merch), not a
// sponsor. Real sponsors appear in a minority of uploads. Explicit sponsor
// grammar ("thanks X for sponsoring") is exempt; URL/credit-style hits are not.
export function dropBoilerplate(rows: PartnershipRow[], itemsChecked: number, share = 0.45, minItems = 6): void {
  if (itemsChecked < minItems) return;
  const perBrand = new Map<string, Set<string>>();
  const explicit = new Set<string>();
  for (const r of rows) {
    const k = r.brand.toLowerCase();
    if (!perBrand.has(k)) perBrand.set(k, new Set());
    perBrand.get(k)!.add(r.contentId);
    if (/sponsor|partner|brought to you|presented by|paid|#ad\b|thank/i.test(r.evidence) || r.relationship === "confirmed_paid" || r.relationship === "disclosed_partnership") explicit.add(k);
  }
  const boiler = new Set<string>();
  for (const [k, ids] of perBrand) {
    if (ids.size >= minItems && ids.size / itemsChecked >= share && !explicit.has(k)) boiler.add(k);
  }
  if (!boiler.size) return;
  for (let i = rows.length - 1; i >= 0; i--) if (boiler.has(rows[i].brand.toLowerCase())) rows.splice(i, 1);
}
