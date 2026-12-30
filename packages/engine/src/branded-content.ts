// Meta's own record of paid partnerships: every post on Instagram or Facebook that carried the paid-partnership
// label since 17 August 2023, with who posted it and which business gave something of value.
//
// Official endpoint: GET /branded_content_search (Graph API). It takes an Instagram username that is EITHER the
// creator OR the brand, so one call answers "who has paid this creator" and also "whom has this brand paid".
// It needs a token whose owner has confirmed their identity with Meta. Off unless META_BRANDED_CONTENT_TOKEN is set.
//
// What it does not have: deals the creator disclosed only in words (#samsungpartner with no label), anything
// before August 2023, and posts that have been deleted. It adds to caption reading; it does not replace it.

import { IgRateLimitError, isValidIgUsername } from "./instagram-client";

const GRAPH = "https://graph.facebook.com/v25.0";
export const LABEL_SINCE = "2023-08-17";

export interface LabelledPost {
  /** The post's short code, the part after /p/ or /reel/. Matches a post read any other way. */
  shortcode: string | null;
  url: string;
  at: string;
  kind: "reel" | "post" | "story" | "facebook" | "other";
  creator: LabelEntity;
  partners: LabelEntity[];
}
export interface LabelEntity { id: string; name: string; handle: string | null }

export const shortcodeOf = (url: string): string | null => String(url || "").match(/instagram\.com\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/)?.[1] || null;

function entity(e: any): LabelEntity {
  const url = String(e?.url || ""), name = String(e?.name || "");
  const fromUrl = url.match(/instagram\.com\/([A-Za-z0-9._]{1,30})\/?(?:\?|$)/)?.[1];
  const handle = fromUrl || (isValidIgUsername(name) && !/\s/.test(name) ? name : null);
  return { id: String(e?.id || ""), name, handle: handle ? handle.toLowerCase() : null };
}
function kindOf(type: string, url: string): LabelledPost["kind"] {
  const t = String(type || "").toLowerCase();
  if (/story/.test(t)) return "story"; if (/reel/.test(t) || /\/reel\//.test(url)) return "reel";
  if (/facebook|^fb/.test(t) || /facebook\.com/.test(url)) return "facebook"; if (/post|image|video|carousel/.test(t) || /\/p\//.test(url)) return "post";
  return "other";
}

export interface LabelSearch { posts: LabelledPost[]; calls: number; /** false when the page limit was hit before the end */ complete: boolean }

/**
 * Every labelled post in a date range for one Instagram username, whether it is the creator or the brand.
 * Dates are inclusive, YYYY-MM-DD. Throws on a refused token so the caller can say the source is down
 * instead of recording "no paid posts".
 */
export async function brandedContentSearch(token: string, username: string, opts: { from?: string; to?: string; maxPages?: number; fetcher?: typeof fetch } = {}): Promise<LabelSearch> {
  const clean = String(username || "").trim().replace(/^@/, "").toLowerCase();
  if (!isValidIgUsername(clean)) throw new Error(`"${username}" is not a valid Instagram username`);
  const get = opts.fetcher || fetch, maxPages = Math.max(1, opts.maxPages ?? 20);
  const q = new URLSearchParams({ ig_username: clean, creation_date_min: opts.from || LABEL_SINCE, creation_date_max: opts.to || new Date().toISOString().slice(0, 10), fields: "creation_date,creator,partners,type,url", limit: "100" });
  const posts: LabelledPost[] = []; const seen = new Set<string>();
  let after: string | null = null, calls = 0;
  while (calls < maxPages) {
    if (after) q.set("after", after);
    // the token travels in a header, never in the address, so it cannot end up in a log
    const res = await get(`${GRAPH}/branded_content_search?${q}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }); calls++;
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json.error) {
      const e = json.error || {}, msg = `Meta label search ${res.status} code=${e.code}: ${e.message || "unknown"}`;
      if ([4, 17, 32, 613].includes(Number(e.code))) throw new IgRateLimitError(msg, Number(e.code));
      throw new Error(msg);
    }
    for (const d of json.data || []) {
      const url = String(d?.url || ""), key = url || JSON.stringify(d); if (seen.has(key)) continue; seen.add(key);
      posts.push({ shortcode: shortcodeOf(url), url, at: String(d?.creation_date || ""), kind: kindOf(d?.type, url), creator: entity(d?.creator), partners: (Array.isArray(d?.partners) ? d.partners : d?.partners?.data || []).map(entity) });
    }
    const next: string | null = json.paging?.cursors?.after || null;
    if (!next || next === after || !(json.data || []).length || (json.paging && "next" in json.paging === false && (json.data || []).length < 100)) return { posts, calls, complete: true };
    after = next;
  }
  return { posts, calls, complete: false };
}
