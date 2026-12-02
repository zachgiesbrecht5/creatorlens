import { describe, it, expect } from "vitest";
import { captionMentions, linkedInstagram, authorFromOembed, pulseFrom, isIgProfileHandle, igReach, type IgRecentPost } from "./instagram-client";

describe("captionMentions", () => {
  it("pulls handles, lowercases, strips trailing dots, skips emails", () => {
    expect(captionMentions("Obsessed with @Eadem.co and @sephora. Shot by @jane_doe. email me hi@gmail.com")).toEqual(["eadem.co", "sephora", "jane_doe"]);
  });
  it("dedupes", () => { expect(captionMentions("@a.b @a.b @c")).toEqual(["a.b", "c"]); });
});

describe("linkedInstagram", () => {
  it("reads instagram.com links", () => { expect(linkedInstagram("Business: x@y.com\nhttps://www.instagram.com/lizzy.hadfield/")).toBe("lizzy.hadfield"); });
  it("reads IG: @handle labels", () => { expect(linkedInstagram("IG: @noni.cyngor | TikTok: @noni")).toBe("noni.cyngor"); });
  it("ignores post links", () => { expect(linkedInstagram("watch instagram.com/p/ABC123/")).toBeNull(); });
});

describe("authorFromOembed", () => {
  it("uses author_name when Meta still sends it", () => { expect(authorFromOembed({ author_name: "Faith.Bui" })).toBe("faith.bui"); });
  it("falls back to the embed html", () => {
    const html = '<blockquote class="instagram-media"><a href="https://www.instagram.com/p/XYZ/?utm_source=ig_embed">View</a><p>A post shared by Ellen Lora (@ellenvlora)</p></blockquote>';
    expect(authorFromOembed({ html })).toBe("ellenvlora");
  });
  it("returns null when nothing names the author", () => { expect(authorFromOembed({ html: '<a href="https://www.instagram.com/p/XYZ/">x</a>' })).toBeNull(); });
});

describe("pulseFrom", () => {
  it("counts posts in the window", () => {
    const now = new Date().toISOString(); const old = new Date(Date.now() - 90 * 864e5).toISOString();
    const p = pulseFrom({ tag: "eadempartner", posts: [{ id: "1", permalink: "", timestamp: now, caption: "", mediaType: "", likes: 0, comments: 0, edge: "top" }, { id: "2", permalink: "", timestamp: old, caption: "", mediaType: "", likes: 0, comments: 0, edge: "top" }] });
    expect(p.posts).toBe(1);
  });
});

import { openerKey, groupOpeners } from "./scan";
describe("openers from the data", () => {
  it("keys on the first words with numbers collapsed", () => {
    expect(openerKey("I gave my 4 year old $10 to pick anything")).toBe("i gave my");
    expect(openerKey("I gave my 4 year old $10", 5)).toBe(openerKey("I gave my 4 year old $15", 5));
    expect(openerKey("How to Swaddle a Newborn 🍼👶🏽 (Day 1)", 3)).toBe("how to swaddle");
  });
  it("groups repeats, labels with the most common line, measures against the median", () => {
    const g = groupOpeners([
      { line: "I gave my 4 year old $10 to pick anything", metric: 660000 },
      { line: "I gave my 4 year old $10 to buy anything", metric: 640000 },
      { line: "I gave my 4 year old $15 to pick anything", metric: 172000 },
      { line: "Doing this every day", metric: 147000 },
    ], 1724);
    expect(g).toHaveLength(1);
    expect(g[0].count).toBe(3);
    expect(g[0].label).toMatch(/^I gave my 4 year old/);
    expect(g[0].mult).toBeGreaterThan(200);
  });
});

import { detectYouTube } from "./youtube";
import { detectInstagram as detIg } from "./instagram";
describe("attribution fixes", () => {
  it("credits the sponsor sentence to the brand it names, not every link", () => {
    const d = detectYouTube({ id: "v", title: "Dad builds", description: "Thanks to Ridge for sponsoring this video! Head to https://ridge.com/LTT\nMy dbrand skin: https://dbrand.com/shop\nBusiness: hello@gmail.com", tags: [] } as any);
    const ridge = d.find((x) => /ridge/i.test(x.brand)); const dbrand = d.find((x) => /dbrand/i.test(x.brand));
    expect(ridge?.confidenceLabel).toBe("High");
    expect(dbrand?.confidenceLabel).toBe("Low");
    expect(d.some((x) => /gmail/i.test(x.brand))).toBe(false);
  });
  it("a bare link or plain hashtag is never High on its own", () => {
    const d = detectYouTube({ id: "v", title: "CUDA tutorial", description: "Docs: https://nvidia.com/cuda\nThis video is sponsored by Babbel. #ad", tags: [] } as any);
    expect(d.find((x) => /nvidia/i.test(x.brand))?.confidenceLabel).toBe("Low");
    expect(d.find((x) => /babbel/i.test(x.brand))?.confidenceLabel).toBe("High");
  });
  it("does not let a brand name run across lines", () => {
    const d = detectYouTube({ id: "v", title: "t", description: "This video is sponsored by Chapter.\nOriginal video source: youtube.com", tags: [] } as any);
    expect(d.find((x) => /chapter/i.test(x.brand))?.brand).toBe("Chapter");
  });
  it("Instagram: the named partner is the deal, co-tagged brands drop to Low", () => {
    const f = detIg("Grabbed my last bottle right before amazon Prime Day rolled around #YTTPPartner #ad");
    const yttp = f.find((x) => /yttp/i.test(x.brand)); const amazon = f.find((x) => /amazon/i.test(x.brand));
    expect(yttp?.label).toBe("High");
    if (amazon) expect(amazon.label).toBe("Low");
  });
});

describe("isIgProfileHandle", () => {
  it("accepts real handles", () => { for (const h of ["jane.doe", "@Jane_Doe", "a", "the.lead.lady"]) expect(isIgProfileHandle(h), h).toBe(true); });
  it("rejects Instagram's own paths and junk", () => { for (const h of ["explore", "reels", "p", "direct", "accounts", "stories", "", "jane doe", "jane/doe", "a".repeat(31), null]) expect(isIgProfileHandle(h), String(h)).toBe(false); });
});

describe("igReach", () => {
  const NOW = Date.parse("2026-12-02T18:00:00Z");
  const daysAgo = (d: number) => new Date(NOW - d * 864e5).toISOString();
  const reel = (views: number | null, d = 10): IgRecentPost => ({ kind: "reel", views, likes: 100, comments: 5, at: daysAgo(d) });
  const car = (likes: number | null, comments: number | null, d = 10): IgRecentPost => ({ kind: "carousel", views: null, likes, comments, at: daysAgo(d) });

  it("averages and takes the median of Reel views", () => {
    const r = igReach([reel(1000), reel(3000), reel(2000)], NOW)!;
    expect(r.reels).toEqual({ n: 3, avg: 2000, median: 2000 });
    expect(r.carousels).toBeNull();
  });
  it("shows how one viral Reel moves the average but not the median", () => {
    const r = igReach([reel(5000), reel(4000), reel(2000000), reel(6000), reel(5000)], NOW)!;
    expect(r.reels!.avg).toBe(404000);
    expect(r.reels!.median).toBe(5000);
  });
  it("uses the middle two for an even count", () => { expect(igReach([reel(10), reel(20), reel(30), reel(40)], NOW)!.reels!.median).toBe(25); });
  it("leaves out Reels still collecting views when three older ones exist", () => {
    const r = igReach([reel(50, 0.1), reel(900, 2), reel(10000, 5), reel(12000, 9), reel(14000, 20)], NOW)!;
    expect(r.reels).toEqual({ n: 3, avg: 12000, median: 12000 });
  });
  it("keeps fresh Reels when that is all there is", () => {
    expect(igReach([reel(50, 0.1), reel(900, 2), reel(10000, 5)], NOW)!.reels).toEqual({ n: 3, avg: 3650, median: 900 });
  });
  it("counts at most the last twelve of each kind", () => {
    const posts = [...Array.from({ length: 12 }, () => reel(100)), ...Array.from({ length: 8 }, () => reel(999999))];
    expect(igReach(posts, NOW)!.reels).toEqual({ n: 12, avg: 100, median: 100 });
    expect(igReach(Array.from({ length: 20 }, () => car(10, 1)), NOW)!.carousels!.n).toBe(12);
  });
  it("ignores Reels with no view count and plain videos and photos", () => {
    const r = igReach([reel(null), { kind: "video", views: 7, likes: 1, comments: 1, at: daysAgo(9) }, { kind: "image", views: null, likes: 9, comments: 1, at: daysAgo(9) }], NOW)!;
    expect(r).toEqual({ reels: null, carousels: null });
  });
  it("averages carousel likes and comments, and copes with hidden likes", () => {
    expect(igReach([car(400, 10), car(600, 20)], NOW)!.carousels).toEqual({ n: 2, likes: 500, comments: 15 });
    expect(igReach([car(null, 10), car(null, 30)], NOW)!.carousels).toEqual({ n: 2, likes: null, comments: 20 });
    expect(igReach([car(null, 10), car(300, 30)], NOW)!.carousels).toEqual({ n: 2, likes: 300, comments: 20 });
  });
  it("tells unknown from none", () => { expect(igReach(null, NOW)).toBeNull(); expect(igReach([], NOW)).toEqual({ reels: null, carousels: null }); });
  it("accepts a zero-view Reel and a missing date", () => { expect(igReach([{ kind: "reel", views: 0, likes: null, comments: null, at: null }], NOW)!.reels).toEqual({ n: 1, avg: 0, median: 0 }); });
});
