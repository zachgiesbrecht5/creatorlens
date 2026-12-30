// YouTube Data API v3 client. Cheap calls only: channels.list (1 unit),
// playlistItems.list (1 unit/page), videos.list (1 unit/50 videos).
// search.list (100 units) is deliberately isolated in searchChannels so the
// budget-heavy path is obvious.

const API = "https://www.googleapis.com/youtube/v3";

export interface YtChannel {
  id: string;
  title: string;
  handle: string;
  subs: number;
  thumbnail: string;
  uploadsPlaylist: string;
  description: string;
}

export interface YtVideo {
  id: string;
  title: string;
  description: string;
  tags: string[];
  publishedAt: string;
  views: number;
  thumbnail: string;
  durationSeconds: number;
  channelId?: string;
  channelTitle?: string;
  /** YouTube's "includes paid promotion" setting. Only read when asked for; null when the answer has no such field. */
  paidFlag?: boolean | null;
}

export interface QuotaMeter { units: number }

async function ytGet(apiKey: string, path: string, params: Record<string, string>, meter?: QuotaMeter, cost = 1) {
  const q = new URLSearchParams({ ...params, key: apiKey });
  const res = await fetch(`${API}/${path}?${q}`);
  if (meter) meter.units += cost;
  if (!res.ok) {
    const body = await res.text();
    const err = new Error(`YouTube ${path} ${res.status}: ${body.substring(0, 300)}`) as Error & { status?: number; quota?: boolean };
    err.status = res.status;
    err.quota = res.status === 403 && /quota/i.test(body);
    throw err;
  }
  return res.json();
}

function parseChannel(ch: any): YtChannel {
  const sn = ch.snippet || {};
  return {
    id: ch.id,
    title: sn.title || ch.id,
    handle: sn.customUrl || "",
    subs: Number((ch.statistics || {}).subscriberCount || 0),
    thumbnail: sn.thumbnails?.medium?.url || sn.thumbnails?.default?.url || "",
    uploadsPlaylist: ch.contentDetails?.relatedPlaylists?.uploads || "UU" + String(ch.id).substring(2),
    description: sn.description || "",
  };
}

/** Resolve a channel by @handle or UC id. 1 unit. */
export async function resolveChannel(apiKey: string, handleOrId: string, meter?: QuotaMeter): Promise<YtChannel | null> {
  const raw = handleOrId.trim().replace(/^@/, "");
  const params: Record<string, string> = { part: "snippet,statistics,contentDetails" };
  if (/^UC[A-Za-z0-9_-]{20,}$/.test(raw)) params.id = raw; else params.forHandle = raw;
  const json = await ytGet(apiKey, "channels", params, meter);
  if (!json.items?.length) return null;
  return parseChannel(json.items[0]);
}

/** Channel search. 100 units per call. Use sparingly (autocomplete should hit the DB first). */
export async function searchChannels(apiKey: string, query: string, max = 8, meter?: QuotaMeter) {
  const json = await ytGet(apiKey, "search", { part: "snippet", type: "channel", maxResults: String(max), q: query }, meter, 100);
  return (json.items || []).map((it: any) => ({
    channelId: it.id?.channelId || it.snippet?.channelId || "",
    title: it.snippet?.title || "",
    description: (it.snippet?.description || "").substring(0, 120),
    thumbnail: it.snippet?.thumbnails?.default?.url || "",
  })).filter((r: any) => r.channelId);
}

/** All video IDs newer than cutoff. 1 unit per 50 videos. */
export async function listVideoIds(apiKey: string, uploadsPlaylist: string, cutoff: Date, meter?: QuotaMeter, maxPages = 100): Promise<string[]> {
  return (await listVideos(apiKey, uploadsPlaylist, cutoff, meter, maxPages)).ids;
}

/** The same list, plus why it stopped: "window" (reached the cutoff), "end" (no more videos) or "post_limit" (ran out of pages). */
export async function listVideos(apiKey: string, uploadsPlaylist: string, cutoff: Date, meter?: QuotaMeter, maxPages = 100): Promise<{ ids: string[]; stopped: "window" | "end" | "post_limit" }> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const params: Record<string, string> = { part: "contentDetails", playlistId: uploadsPlaylist, maxResults: "50" };
    if (pageToken) params.pageToken = pageToken;
    const json = await ytGet(apiKey, "playlistItems", params, meter);
    let reachedCutoff = false;
    for (const it of json.items || []) {
      const cd = it.contentDetails || {};
      if (!cd.videoId) continue;
      if (cd.videoPublishedAt && new Date(cd.videoPublishedAt) < cutoff) { reachedCutoff = true; break; }
      ids.push(cd.videoId);
    }
    if (reachedCutoff) return { ids, stopped: "window" };
    if (!json.nextPageToken) return { ids, stopped: "end" };
    pageToken = json.nextPageToken;
  }
  return { ids, stopped: "post_limit" };
}

function isoDurationToSeconds(d: string): number {
  const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d || "");
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

/** Video details in batches of 50. 1 unit per batch, with or without the paid-promotion flag. */
export async function getVideos(apiKey: string, ids: string[], meter?: QuotaMeter, opts: { paidFlag?: boolean } = {}): Promise<YtVideo[]> {
  const out: YtVideo[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const json = await ytGet(apiKey, "videos", { part: "snippet,statistics,contentDetails" + (opts.paidFlag ? ",paidProductPlacementDetails" : ""), id: batch.join(",") }, meter);
    for (const v of json.items || []) {
      const sn = v.snippet || {};
      out.push({
        id: v.id,
        title: sn.title || "",
        description: sn.description || "",
        tags: sn.tags || [],
        publishedAt: sn.publishedAt || "",
        views: Number((v.statistics || {}).viewCount || 0),
        thumbnail: sn.thumbnails?.medium?.url || "",
        durationSeconds: isoDurationToSeconds(v.contentDetails?.duration),
        channelId: sn.channelId || "",
        channelTitle: sn.channelTitle || "",
        ...(opts.paidFlag ? { paidFlag: typeof v.paidProductPlacementDetails?.hasPaidProductPlacement === "boolean" ? v.paidProductPlacementDetails.hasPaidProductPlacement : null } : {}),
      });
    }
  }
  return out;
}

/** Video search -> the channels behind the matching videos. 100 units per call. */
export async function searchVideoChannels(apiKey: string, query: string, max = 25, meter?: QuotaMeter) {
  const json = await ytGet(apiKey, "search", { part: "snippet", type: "video", maxResults: String(max), q: query, order: "date" }, meter, 100);
  const seen = new Map<string, { channelId: string; title: string; videoId: string; videoTitle: string; publishedAt: string }>();
  for (const it of json.items || []) {
    const cid = it.snippet?.channelId; if (!cid || seen.has(cid)) continue;
    seen.set(cid, { channelId: cid, title: it.snippet?.channelTitle || "", videoId: it.id?.videoId || "", videoTitle: it.snippet?.title || "", publishedAt: it.snippet?.publishedAt || "" });
  }
  return [...seen.values()];
}

/** The channel's most recent uploads (ids), cheap: 1 unit. */
export async function recentVideoIds(apiKey: string, uploadsPlaylist: string, n = 3, meter?: QuotaMeter): Promise<string[]> {
  const json = await ytGet(apiKey, "playlistItems", { part: "contentDetails", playlistId: uploadsPlaylist, maxResults: String(n) }, meter);
  return (json.items || []).map((it: any) => it.contentDetails?.videoId).filter(Boolean);
}

/** Channel descriptions for up to 50 channel ids in one call (1 unit). Used to find
 *  the creator's linked Instagram so a brand scan can print both platforms. */
export async function channelDescriptions(apiKey: string, ids: string[], meter?: QuotaMeter): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 50) {
    const json = await ytGet(apiKey, "channels", { part: "snippet", id: ids.slice(i, i + 50).join(","), maxResults: "50" }, meter);
    for (const it of json.items || []) out.set(it.id, String(it.snippet?.description || ""));
  }
  return out;
}

/** Video search for Title Search. 100 units per call, up to 50 ids. `duration`: any | short (<4 min) | medium | long. */
export async function searchVideoIds(apiKey: string, query: string, opts: { order?: "relevance" | "viewCount"; publishedAfter?: Date; max?: number; duration?: "any" | "short" | "medium" | "long"; lang?: string; region?: string } = {}, meter?: QuotaMeter): Promise<string[]> {
  const params: Record<string, string> = { part: "id", type: "video", maxResults: String(Math.min(50, opts.max || 50)), q: query, order: opts.order || "relevance", safeSearch: "none" };
  if (opts.publishedAfter) params.publishedAfter = opts.publishedAfter.toISOString().replace(/\.\d+Z$/, "Z");
  if (opts.duration && opts.duration !== "any") params.videoDuration = opts.duration;
  if (opts.lang) params.relevanceLanguage = opts.lang;
  if (opts.region) params.regionCode = opts.region;
  const json = await ytGet(apiKey, "search", params, meter, 100);
  return (json.items || []).map((it: any) => it.id?.videoId).filter(Boolean);
}

export interface YtChannelStats { id: string; title: string; handle: string; subs: number; totalViews: number; videoCount: number; uploadsPlaylist: string; thumbnail: string }
/** Channel statistics for up to 50 ids per call (1 unit each call). */
export async function channelStats(apiKey: string, ids: string[], meter?: QuotaMeter): Promise<Map<string, YtChannelStats>> {
  const out = new Map<string, YtChannelStats>();
  const uniq = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 50) {
    const json = await ytGet(apiKey, "channels", { part: "snippet,statistics,contentDetails", id: uniq.slice(i, i + 50).join(","), maxResults: "50" }, meter);
    for (const ch of json.items || []) {
      const p = parseChannel(ch); const st = ch.statistics || {};
      out.set(p.id, { id: p.id, title: p.title, handle: p.handle, subs: p.subs, totalViews: Number(st.viewCount || 0), videoCount: Number(st.videoCount || 0), uploadsPlaylist: p.uploadsPlaylist, thumbnail: p.thumbnail });
    }
  }
  return out;
}

/** The channel's latest uploads (up to 50 ids) in one call: 1 unit. */
export async function latestVideoIds(apiKey: string, uploadsPlaylist: string, n = 50, meter?: QuotaMeter): Promise<string[]> {
  const json = await ytGet(apiKey, "playlistItems", { part: "contentDetails", playlistId: uploadsPlaylist, maxResults: String(Math.min(50, n)) }, meter);
  return (json.items || []).map((it: any) => it.contentDetails?.videoId).filter(Boolean);
}
