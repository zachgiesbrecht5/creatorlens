// Scans end to end against a fake Instagram, YouTube and Meta library: what was read, why it stopped, and what
// each source adds. No network.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { brandedContentSearch, LABEL_SINCE, shortcodeOf } from "./branded-content";
import { coverageFromJob, coverageLine, isComplete } from "./coverage";
import { IgRateLimitError } from "./instagram-client";
import { addLearnedAliases, resetAliases } from "./registry";
import { scanInstagram, scanYouTube } from "./scan";
import { loadVocabulary } from "./vocabulary";

beforeAll(() => { loadVocabulary(); });
beforeEach(() => { resetAliases(); addLearnedAliases({ corsair: "Corsair" }); });
afterEach(() => { vi.unstubAllGlobals(); });

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) }) as unknown as Response;
const day = (n: number) => new Date(Date.UTC(2026, 10, 30) - n * 864e5).toISOString();
const token = { igUserId: "1", accessToken: "test" };

/** An Instagram account with `total` posts, served in pages; `short` makes one page come back smaller than asked. */
function instagram(total: number, opts: { short?: number; captions?: Record<number, string> } = {}) {
  let calls = 0;
  const all = Array.from({ length: total }, (_, i) => ({ id: `m${i}`, caption: opts.captions?.[i] ?? "A quiet day at home", permalink: `https://www.instagram.com/p/CODE${String(i).padStart(4, "0")}/`, timestamp: day(i), like_count: 10, comments_count: 1, media_type: "IMAGE" }));
  vi.stubGlobal("fetch", async (url: string) => {
    calls++;
    const q = decodeURIComponent(url), size = Number(q.match(/media\.limit\((\d+)\)/)![1]), from = Number(q.match(/\.after\((\d+)\)/)?.[1] || 0);
    const page = all.slice(from, from + size), to = from + page.length;
    const shown = opts.short === calls ? page.slice(0, -3) : page;                              // Meta held three posts back on this page
    return json({ business_discovery: { ...(from ? {} : { id: "99", username: "a.creator", name: "A", followers_count: 5, media_count: total }), media: { data: shown, paging: { cursors: to < total ? { after: String(to) } : {} } } } });
  });
  return () => calls;
}

describe("what an Instagram scan read", () => {
  it("says it read everything when the account runs out of posts", async () => {
    instagram(120);
    const r = await scanInstagram(token, "a.creator");
    expect(r.coverage).toMatchObject({ read: 120, total: 120, stopped: "end", detector: "v1", sources: ["text"] });
    expect(isComplete(r.coverage)).toBe(true);
    expect(coverageLine(r.coverage).text).toBe("Read all 120 posts, back to Aug 2026.");
  });

  it("does not claim the whole account when Instagram stops answering early", async () => {
    vi.stubGlobal("fetch", async (url: string) => { const q = decodeURIComponent(url), first = !/\.after\(/.test(q); return json({ business_discovery: { ...(first ? { id: "99", username: "a.creator", name: "A", followers_count: 5, media_count: 900 } : {}), media: first ? { data: Array.from({ length: 50 }, (_, i) => ({ id: `p${i}`, caption: "hi", permalink: `https://www.instagram.com/p/X${i}/`, timestamp: "2026-11-01T00:00:00Z", media_type: "IMAGE", like_count: 1, comments_count: 0 })), paging: { cursors: { after: "50" } } } : { data: [] } } }); });
    const r = await scanInstagram(token, "a.creator");
    expect(r.coverage).toMatchObject({ read: 50, total: 900, stopped: "unknown" });
    expect(isComplete(r.coverage)).toBe(false);
    expect(coverageLine(r.coverage).text).toBe("Read 50 of the 900 posts this account has, back to Nov 2026.");
  });

  it("says older posts were not read when it stops at the limit", async () => {
    instagram(900);
    const r = await scanInstagram(token, "a.creator");
    expect(r.coverage).toMatchObject({ read: 250, total: 900, stopped: "post_limit" });
    expect(isComplete(r.coverage)).toBe(false);
    expect(coverageLine(r.coverage).text).toMatch(/^Read the latest 250 posts, back to \w{3} 2026\. Older posts were not read\.$/);
    expect(coverageLine(r.coverage).empty).toBe("No deals found in the latest 250 posts. Older posts were not read.");
  });

  it("keeps reading past a short page in the middle (it used to stop there)", async () => {
    const calls = instagram(200, { short: 2 });
    const r = await scanInstagram(token, "a.creator");
    expect(r.itemsChecked).toBe(197);
    expect(calls()).toBe(4);
  });

  it("does not ask for a page it does not need", async () => {
    const calls = instagram(30);
    await scanInstagram(token, "a.creator");
    expect(calls()).toBe(1);
  });

  it("a long read that runs into Instagram's limit keeps what it has, a short one starts over later", async () => {
    const limitAfter = (n: number) => { let calls = 0; vi.stubGlobal("fetch", async (url: string) => { if (++calls > n) return json({ error: { message: "Application request limit reached", code: 4 } }); const q = decodeURIComponent(url), from = Number(q.match(/\.after\((\d+)\)/)?.[1] || 0);
      return json({ business_discovery: { ...(from ? {} : { id: "99", username: "a.creator", name: "A", followers_count: 5, media_count: 900 }), media: { data: Array.from({ length: 50 }, (_, i) => ({ id: `m${from + i}`, caption: "x", permalink: `https://www.instagram.com/p/C${from + i}/`, timestamp: day(from + i) })), paging: { cursors: { after: String(from + 50) } } } } }); }); };
    limitAfter(7); const r = await scanInstagram(token, "a.creator", 1000);
    expect(r.coverage).toMatchObject({ read: 350, total: 900, stopped: "post_limit" }); expect(r.limited).toMatchObject({ appWide: true });
    limitAfter(3); await expect(scanInstagram(token, "a.creator", 1000)).rejects.toBeInstanceOf(IgRateLimitError);
  });

  it("marks a background scan as quick", async () => {
    instagram(900);
    const r = await scanInstagram(token, "a.creator", 120, { quick: true });
    expect(r.coverage).toMatchObject({ read: 120, stopped: "quick" });
    expect(coverageLine(r.coverage).text).toMatch(/^Quick scan: read the latest 120 posts/);
  });
});

describe("Instagram's paid-partnership label as a source", () => {
  const label = (code: string, partner: string, at = "2026-11-20", creator = "a.creator") => ({ shortcode: code, url: `https://www.instagram.com/reel/${code}/`, at, kind: "reel" as const, creator: { id: "99", name: creator, handle: creator }, partners: [{ id: "5", name: partner, handle: partner }] });

  it("finds a paid post whose caption says nothing, and one older than the scan reached", async () => {
    instagram(10, { captions: { 3: "New grinder day" } });
    const without = await scanInstagram(token, "a.creator", 250, { detector: "v2" });
    expect(without.rows.filter((r) => r.confidenceLabel === "High")).toEqual([]);
    const r = await scanInstagram(token, "a.creator", 250, { detector: "v2", labels: [label("CODE0003", "lafeeca.official"), label("OLDER01", "anker", "2024-02-02")] });
    const paid = r.rows.filter((x) => x.relationship === "confirmed_paid");
    expect(paid.map((x) => [x.brandHandle, x.contentId, x.confidenceLabel])).toEqual(expect.arrayContaining([["lafeeca.official", "m3", "High"], ["anker", "label:OLDER01", "High"]]));
    expect(r.coverage?.sources).toEqual(["text", "instagram_label"]);
  });

  it("ignores library entries where the account was the brand, not the creator", async () => {
    instagram(5);
    const r = await scanInstagram(token, "a.creator", 250, { detector: "v2", labels: [label("ZZZZ01", "a.creator", "2026-11-01", "someone.else")] });
    expect(r.rows).toEqual([]);
  });

  it("reads Meta's answer, follows pages and never puts the token in the address", async () => {
    const seen: { url: string; auth: string }[] = [];
    const fetcher = (async (url: string, init: any) => {
      seen.push({ url, auth: init.headers.Authorization });
      const second = /after=p2/.test(url);
      return json({ data: Array.from({ length: second ? 1 : 100 }, (_, i) => ({ creation_date: "2026-11-02T10:00:00+0000", type: "INSTAGRAM_REEL", url: `https://www.instagram.com/reel/${second ? "LAST00" : `ABCDE${i}`}/`, creator: { id: "1", name: "Some Creator", url: "https://www.instagram.com/some.creator" }, partners: [{ id: "2", name: "Brand Co", url: "https://www.instagram.com/brandco/" }] })), paging: { cursors: second ? {} : { after: "p2" } } });
    }) as unknown as typeof fetch;
    const r = await brandedContentSearch("secret-token", "@BrandCo", { to: "2026-12-01", fetcher });
    expect(r).toMatchObject({ calls: 2, complete: true }); expect(r.posts).toHaveLength(101);
    expect(r.posts[0]).toMatchObject({ shortcode: "ABCDE0", kind: "reel", creator: { handle: "some.creator" }, partners: [{ handle: "brandco" }] });
    expect(seen[0].url).toContain(`creation_date_min=${LABEL_SINCE}`); expect(seen[0].url).toContain("ig_username=brandco");
    expect(seen.every((s) => !s.url.includes("secret-token") && s.auth === "Bearer secret-token")).toBe(true);
  });

  it("fails loudly instead of reporting no paid posts", async () => {
    const refuse = (code: number) => (async () => json({ error: { code, message: "nope" } }, 400)) as unknown as typeof fetch;
    await expect(brandedContentSearch("t", "brandco", { fetcher: refuse(190) })).rejects.toThrow(/code=190/);
    await expect(brandedContentSearch("t", "brandco", { fetcher: refuse(613) })).rejects.toBeInstanceOf(IgRateLimitError);
  });

  it("matches posts by short code whatever the link looks like", () => {
    expect(shortcodeOf("https://www.instagram.com/a.creator/reel/Dgf-AfNB8Hm/?x=1")).toBe("Dgf-AfNB8Hm");
    expect(shortcodeOf("https://www.instagram.com/p/DYiFCJrFhOn/")).toBe("DYiFCJrFhOn");
    expect(shortcodeOf("https://www.instagram.com/a.creator/")).toBe(null);
  });
});

describe("the detector switch", () => {
  const caption = "Movie night with corsair, link in bio #ad";
  it("keeps today's rows and records only the differences in shadow mode", async () => {
    instagram(6, { captions: { 1: caption, 2: "Weeknight dinner. Thank you to officialfritos for the crunch #ad" } });
    const v1 = await scanInstagram(token, "a.creator"), shadow = await scanInstagram(token, "a.creator", 250, { detector: "shadow" });
    expect(shadow.rows).toEqual(v1.rows);
    expect(shadow.coverage?.detector).toBe("v1");
    expect(shadow.shadow?.map((d) => d.contentId)).toContain("m2");
    expect(v1.shadow).toBeUndefined();
  });
});

describe("what a YouTube scan read", () => {
  const parts: string[] = [];
  function youtube(videos: { days: number; description?: string; paid?: boolean }[], pageSize = 50) {
    parts.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      const u = new URL(url), p = u.searchParams;
      if (u.pathname.endsWith("/channels")) return json({ items: [{ id: "UC1", snippet: { title: "Bench Lab", customUrl: "@benchlab" }, statistics: { subscriberCount: "10", videoCount: String(videos.length) }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] });
      if (u.pathname.endsWith("/playlistItems")) { const from = Number(p.get("pageToken") || 0), slice = videos.slice(from, from + pageSize); return json({ items: slice.map((v, i) => ({ contentDetails: { videoId: `v${from + i}`, videoPublishedAt: new Date(Date.now() - v.days * 864e5).toISOString() } })), nextPageToken: from + pageSize < videos.length ? String(from + pageSize) : undefined }); }
      parts.push(p.get("part")!);
      return json({ items: p.get("id")!.split(",").map((id) => { const v = videos[Number(id.slice(1))]; return { id, snippet: { title: "Video", description: v.description || "", publishedAt: new Date(Date.now() - v.days * 864e5).toISOString() }, statistics: { viewCount: "5" }, contentDetails: { duration: "PT5M" }, ...(p.get("part")!.includes("paid") ? { paidProductPlacementDetails: { hasPaidProductPlacement: !!v.paid } } : {}) }; }) });
    });
  }

  it("asks for exactly what production asks for today unless the second detector is on", async () => {
    youtube([{ days: 3 }]);
    await scanYouTube("k", "@benchlab"); expect(parts).toEqual(["snippet,statistics,contentDetails"]);
    await scanYouTube("k", "@benchlab", { detector: "v2" }); expect(parts[1]).toBe("snippet,statistics,contentDetails,paidProductPlacementDetails");
  });

  it("finds a paid video that only YouTube's flag gives away", async () => {
    youtube([{ days: 3, paid: true, description: "Thanks for watching" }, { days: 9 }]);
    expect((await scanYouTube("k", "@benchlab")).rows).toEqual([]);
    const r = await scanYouTube("k", "@benchlab", { detector: "v2" });
    expect(r.rows).toHaveLength(1); expect(r.rows[0]).toMatchObject({ contentId: "v0", relationship: "confirmed_paid", review: true });
    expect(r.coverage?.sources).toEqual(["text", "youtube_flag"]);
  });

  it("tells a full window from a quick scan", async () => {
    youtube([...Array(70)].map((_, i) => ({ days: i * 5 })).concat([{ days: 900 }]));
    const full = await scanYouTube("k", "@benchlab");
    expect(full.coverage).toMatchObject({ read: 70, stopped: "window", window_days: 730 });
    expect(coverageLine(full.coverage).text).toBe("Read all 70 videos from the last 24 months. Anything older was not read.");
    const quick = await scanYouTube("k", "@benchlab", { lookbackDays: 365, maxVideos: 20 });
    expect(quick.coverage).toMatchObject({ read: 20, stopped: "quick" }); expect(isComplete(quick.coverage)).toBe(false);
  });
});

describe("coverage of scans stored before it was recorded", () => {
  it("is worked out from the job", () => {
    const line = (j: Parameters<typeof coverageFromJob>[0]) => coverageLine(coverageFromJob(j));
    expect(line({ platform: "instagram", items_checked: 250 })).toMatchObject({ complete: false, text: "Read the latest 250 posts. Older posts were not read." });
    expect(line({ platform: "instagram", items_checked: 183 })).toMatchObject({ complete: false, text: "Read 183 posts. Whether older ones exist was not recorded." });      // 183 may be all of them; nobody wrote it down
    expect(line({ platform: "instagram", items_checked: 120, source: "discover" }).complete).toBe(false);
    expect(line({ platform: "youtube", items_checked: 212 }).text).toBe("Read all 212 videos from the last 24 months. Anything older was not read.");
    expect(line({ platform: "youtube", items_checked: 5000 }).complete).toBe(false);
    expect(line({ platform: "youtube", items_checked: 90, source: "neighborhood" }).complete).toBe(false);
  });
  it("never reads as a clean history when nothing was read", () => {
    expect(coverageLine(coverageFromJob({ platform: "instagram", items_checked: 0 })).empty).toBe("No posts could be read. This does not mean there are no deals.");
    expect(coverageLine(null).complete).toBe(false);
  });
});
