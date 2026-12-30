// The decisions the worker makes about what to keep, hide, retire and trust. Pure functions and fakes: no network, no database.
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import type { Coverage } from "@creatorlens/engine";
import { backupAll, backupTable, inParts } from "./backup";
import { fileOwnBrands, returnOwnBrands, junkDecision } from "./classify";
import { flags } from "./flags";
import { alertOnce } from "./observe";
import { allRows, brandHomes, dbFeatures, forgetFeatures, forgetHomes, missingColumn, readThatFar, mergeCoverage, NO_DECISIONS, readDecisions, respectDecisions, shadowChanges, staleRows, supersede, type StoredRow } from "./scanrecord";
import { siteFits } from "./sites";
import { newOnPrint, notThere } from "./watch";
import { loadVocabulary } from "@creatorlens/engine/vocabulary";

loadVocabulary();

const cov = (o: Partial<Coverage>): Coverage => ({ platform: "instagram", detector: "v1", read: 250, total: null, oldest: null, newest: null, stopped: "post_limit", window_days: null, sources: ["text"], at: "", ...o });

describe("switches", () => {
  it("read more Instagram posts only when asked, within reason", () => { expect([undefined, "", "abc", "50", "1000", "99999"].map((v) => flags({ IG_DEEP_POSTS: v } as any).deepPosts)).toEqual([undefined, undefined, undefined, undefined, 1000, 2000]); });
  it("change nothing when unset or misspelled", () => {
    expect(flags({} as any)).toEqual({ ig: "v1", yt: "v1", supersede: false, captions: false, labelToken: null });
    expect(flags({ IG_DETECTOR: "V2", YT_DETECTOR: "yes", META_BRANDED_CONTENT_TOKEN: "PASTE_ME" } as any)).toMatchObject({ ig: "v1", yt: "v1", labelToken: null });
    expect(flags({ IG_DETECTOR: "v2", YT_DETECTOR: "shadow", SUPERSEDE_STALE: "on" } as any)).toMatchObject({ ig: "v2", yt: "shadow", supersede: true });
  });
});

describe("hiding a brand", () => {
  it("never follows the model alone when two creators disclosed deals", () => {
    expect(junkDecision("Walmart", 87)).toBe("review");
    expect(junkDecision("Shark", 2)).toBe("review");
  });
  it("still hides names nobody backs up, and ordinary language whoever backs it", () => {
    expect(junkDecision("Sidewalk Chalk Day", 1)).toBe("hide");
    expect(junkDecision("Any Service Provider", 40)).toBe("hide");
    expect(junkDecision("Everyone", 200)).toBe("hide");
  });
});

describe("a guessed website", () => {
  const page = (origin: string, title: string | null, description: string | null = null) => ({ origin, title, description });
  it("is refused when it belongs to somebody else", () => {
    expect(siteFits("Fellow", "fellow.com", page("https://www.domainnames.com", "Fellow.com is for sale"))).toBe(false);
    expect(siteFits("Bear", "bear.com", page("https://www.jpmorgan.com", "J.P. Morgan"))).toBe(false);
    expect(siteFits("Shark", "shark.com", page("https://www.shark.com", "Greg Norman Company"))).toBe(false);
  });
  it("is kept when the page says the name", () => {
    expect(siteFits("Gymshark", "gymshark.com", page("https://www.gymshark.com", "Gymshark Official Store"))).toBe(true);
    expect(siteFits("Mint Mobile", "mintmobile.com", page("https://www.mintmobile.com", "Mint Mobile | Wireless that's Easy"))).toBe(true);
  });
  it("does not mistake a shop's bot protection for somebody else's site", () => {
    expect(siteFits("Adidas", "adidas.com", page("https://www.adidas.com", "Access Denied"))).toBe(true);
    expect(siteFits("Squarespace", "squarespace.com", page("https://www.squarespace.com", "Just a moment..."))).toBe(true);
    expect(siteFits("Shark", "shark.com", page("https://www.shark.com", "Just a moment..."))).toBe(false);
    expect(siteFits("Zorvex", "zorvex.com", page("https://www.zorvex.com", "Home"))).toBe(true);
  });
  it("trusts a silent page only for a distinctive name", () => {
    expect(siteFits("Factor", "factor.com", page("https://www.factor.com", null))).toBe(false);
    expect(siteFits("Lululemon", "lululemon.com", page("https://www.lululemon.com", null))).toBe(true);
  });
});

describe("rows a new scan no longer supports", () => {
  const row = (id: string, content: string, o: Partial<StoredRow> = {}): StoredRow => ({ id, brand_id: "b1", content_id: content, status: "auto", status_reason: null, ...o });
  it("retires only what was read again and not found", () => {
    const stored = [row("kept", "p1"), row("gone", "p2"), row("not-reached", "p99"), row("person-said-yes", "p2", { status: "confirmed" }), row("person-said-no", "p1", { status: "rejected" })];
    expect(staleRows(stored, ["p1", "p2"], ["b1|p1"])).toEqual({ retire: ["gone"], restore: [] });
  });
  it("brings a retired row back when it is found again, but never one a person rejected", () => {
    const stored = [row("back", "p1", { status: "rejected", status_reason: "superseded:v2:2026-12-29" }), row("stays-out", "p1", { status: "rejected", brand_id: "b1" })];
    expect(staleRows(stored, ["p1"], ["b1|p1"])).toEqual({ retire: [], restore: ["back"] });
  });
  it("keeps a deal that Instagram's own label proved when the scan did not ask for the labels", () => {
    const stored = [row("by-label", "p1", { signal_type: "Paid - Instagram label" }), row("by-words", "p2", { signal_type: "Paid - explicit" })];
    expect(staleRows(stored, ["p1", "p2"], [])).toEqual({ retire: ["by-words"], restore: [] });
    expect(staleRows(stored, ["p1", "p2"], [], true).retire).toEqual(["by-label", "by-words"]);
  });
});

describe("posts a person has already judged", () => {
  const r = (brand: string, contentId: string, review?: boolean) => ({ brand, contentId, ...(review === undefined ? {} : { review }) }), id = (x: { brand: string }) => x.brand;
  const d = { confirmed: new Set(["Acme|yes"]), confirmedPosts: new Set(["yes"]), refusedPosts: new Set(["no"]), stored: new Set(["Acme|yes", "Seen|no", "Waiting|no"]), waiting: new Set(["Waiting|no"]) };
  it("do not come back as unsure", () => {
    expect(respectDecisions([r("Acme", "yes"), r("Other (?)", "yes"), r("(unknown)", "no"), r("Guess", "no", true), r("Fresh (?)", "new")], d, id).map((x) => `${x.brand}|${x.contentId}`)).toEqual(["Acme|yes", "Fresh (?)|new"]);
  });
  it("show a new, certain brand on a refused post to a person first, and leave the ones already there alone", () => {
    expect(respectDecisions([r("New", "no"), r("Seen", "no"), r("Else", "new")], d, id)).toEqual([r("New", "no", true), r("Seen", "no"), r("Else", "new")]);
  });
  it("keep waiting until somebody has looked, however often the post is read", () => { expect(respectDecisions([r("Waiting", "no")], d, id)).toEqual([r("Waiting", "no", true)]); });
  it("on YouTube, another unsure sponsor of the same video still reaches a person", () => {
    const rows = [r("Second (?)", "yes"), r("Second", "no", true), r("Seen", "no", true), r("(unknown - check post)", "no")];
    expect(respectDecisions(rows, d, id, true).map((x) => `${x.brand}|${x.contentId}`)).toEqual(["Second (?)|yes", "Second|no"]); expect(respectDecisions(rows, d, id)).toEqual([]);
  });
  it("once somebody has said who paid for a video, another brand's code on it is just a code", () => {
    const row = { ...r("Other", "yes", true), signalType: "Discount Code, video marked as paid" };
    expect(respectDecisions([row], d, id, true)).toEqual([{ ...row, review: false }]); expect(respectDecisions([{ ...row, contentId: "new" }], d, id, true)[0].review).toBe(true);
  });
  it("change nothing for a creator nobody has reviewed", () => { const rows = [r("(unknown)", "p1")]; expect(respectDecisions(rows, NO_DECISIONS, id)).toBe(rows); });
  it("are read from the rows, and a later yes beats an earlier no", async () => {
    const row = (brand_id: string, content_id: string, status: string, status_reason: string | null = null, needs_review = false) => ({ id: brand_id + content_id, creator_id: "c1", brand_id, content_id, status, status_reason, needs_review });
    const db = fakeDb({ partnerships: [row("a", "p1", "confirmed", "reviewed"), row("b", "p2", "rejected", "reviewed-not-a-deal"), row("c", "p2", "auto"), row("w", "p2", "auto", null, true), row("d", "p3", "rejected", "reviewed-not-a-deal"), row("e", "p3", "confirmed"), row("f", "p4", "rejected", "superseded:v2:2026-12-29"), row("g", "p5", "rejected", "reviewed")] });
    const got = await readDecisions(db.client, "c1");
    expect([[...got.confirmed], [...got.refusedPosts], [...got.stored].sort(), [...got.waiting]]).toEqual([["a|p1", "e|p3"], ["p2"], ["a|p1", "b|p2", "c|p2", "d|p3", "e|p3", "w|p2"], ["w|p2"]]);
  });
  it("are left out when the database was rolled back under a running worker", async () => {
    const db = fakeDb({ partnerships: [] }, { missing: ["partnerships.content_id,brand_id,status"] });
    expect(await readDecisions(db.client, "c1")).toBe(NO_DECISIONS);
  });
});

describe("the side-by-side list", () => {
  const diff = (contentId: string, before: string[], after: string[]) => ({ contentId, url: "", title: "", before, after });
  it("asks again when a reading changed, and lets go of posts both readers now agree on", () => {
    const stored = [{ content_id: "same", v1: ["A"], v2: ["B"], verdict: "v2" }, { content_id: "changed", v1: ["A"], v2: ["B"], verdict: "v2" }, { content_id: "agreed", v1: ["A"], v2: ["B"], verdict: null }, { content_id: "not-read", v1: ["A"], v2: ["B"], verdict: "v1" }];
    const got = shadowChanges(stored, [diff("same", ["A"], ["B"]), diff("changed", ["A"], ["C"]), diff("new", ["A"], [])], ["same", "changed", "agreed", "new"]);
    expect([[...got.again], got.agreed]).toEqual([["changed"], ["agreed"]]);
  });
});

describe("reading further back", () => {
  const at = (coverage: any) => fakeDb({ creators: [{ platform: "instagram", handle: "a.creator", coverage }], partnerships: [{ relationship: null }], content_items: [{ content_id: "x" }], detector_shadow: [{ id: 1 }], brands: [{ review_reason: null }] }).client;
  it("happens once for each creator, and again with a new reader", async () => {
    expect(await readThatFar(at(cov({ read: 250, stopped: "post_limit", detector: "v2" })), "@A.Creator", 1000, "v2")).toBe(false); forgetFeatures();
    expect(await readThatFar(at(cov({ read: 1000, stopped: "post_limit", detector: "v2" })), "a.creator", 1000, "v2")).toBe(true); forgetFeatures();
    expect(await readThatFar(at(cov({ read: 180, stopped: "end", detector: "v2" })), "a.creator", 1000, "v2")).toBe(true); forgetFeatures();
    expect(await readThatFar(at(cov({ read: 1000, stopped: "post_limit", detector: "v1" })), "a.creator", 1000, "v2")).toBe(false); forgetFeatures();
    expect(await readThatFar(at(null), "a.creator", 1000, "v2")).toBe(false);
  });
});

describe("news on a watched print", () => {
  const now = Date.UTC(2026, 11, 29), wall = [{ brand: "LEGO", last_seen: "2026-12-20" }, { brand: "Walmart", last_seen: "2026-05-02" }, { brand: "Klaris", last_seen: "2026-12-10" }, { brand: "Dyson (?)", last_seen: "2026-12-11" }];
  it("is a recent deal with a brand that was not there, not a renamed or un-hidden one", () => {
    expect(newOnPrint(wall, ["LEGO (?)", "Dyson"], now).map((b) => b.brand)).toEqual(["Klaris"]);
  });
});

describe("watched accounts that are not there", () => {
  it("are left alone after three tries, and only for that reason", () => {
    const fail = (handle: string, error: string, n: number) => Array.from({ length: n }, () => ({ platform: "instagram", handle, error })), gone = "Meta 400 code=110 sub=2207013: Invalid user id";
    expect([...notThere([...fail("Renamed.One", gone, 3), ...fail("new.trouble", gone, 2), ...fail("busy", "Meta 500 code=1: An unknown error occurred", 9)])]).toEqual(["instagram:renamed.one"]);
    expect(notThere([...fail("a", "No business_discovery data for @a (private, personal, or nonexistent account)", 5), ...fail("b", "Meta 400 code=100 sub=33: Object with ID does not exist", 5), ...fail("c", "Meta 400 code=190: Error validating access token", 5)]).size).toBe(0);      // an empty answer, a dead login: not proof
    expect([...notThere(Array.from({ length: 3 }, () => ({ platform: "youtube", handle: "Gone", error: "Channel not found: gone" })))]).toEqual(["youtube:gone"]);
  });
  it("are tried again once they have been read", () => {
    const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T06:00:00Z`, failed = [1, 2, 3, 20].map((n) => ({ platform: "instagram", handle: "back", error: "code=110 sub=2207013", finished_at: day(n) }));
    expect(notThere(failed).size).toBe(1); expect(notThere(failed, new Map([["instagram:back", Date.parse(day(10))]])).size).toBe(0);
  });
});

describe("coverage across scans", () => {
  it("a scan that was cut short does not shrink what a longer one read", () => {
    const long = cov({ read: 250, total: 251, stopped: "post_limit", oldest: "2025-01-01" }), cut = cov({ read: 50, total: 252, stopped: "unknown", oldest: "2026-11-01", newest: "2026-12-29" });
    expect(mergeCoverage(long, cut)).toMatchObject({ read: 250, stopped: "post_limit", oldest: "2025-01-01", newest: "2026-12-29", total: 252 });
    expect(mergeCoverage(cov({ read: 100, stopped: "quick" }), cut)).toMatchObject({ read: 50, stopped: "unknown" });
  });
  it("twelve months in the background do not replace twenty-four read in full", () => {
    const full = cov({ platform: "youtube", read: 90, stopped: "window", window_days: 730 });
    expect(mergeCoverage(full, cov({ platform: "youtube", read: 40, stopped: "window", window_days: 365 }))).toBe(full);
    expect(mergeCoverage(cov({ platform: "youtube", read: 40, stopped: "window", window_days: 365 }), full)).toBe(full);
  });
  it("a quick scan does not shrink what a print has read", () => {
    expect(mergeCoverage(cov({ read: 250 }), cov({ read: 120, stopped: "quick" })).read).toBe(250);
    expect(mergeCoverage(cov({ read: 60, stopped: "quick" }), cov({ read: 120, stopped: "quick" })).read).toBe(120);
    expect(mergeCoverage(cov({ read: 250 }), cov({ read: 251, stopped: "end" })).stopped).toBe("end");
  });
  it("a usual scan after a long one keeps what the long one reached", () => {
    const long = cov({ read: 1000, oldest: "2023-02-01", newest: "2026-11-01", at: "2026-11-02" }), usual = cov({ read: 250, oldest: "2025-12-01", newest: "2026-12-28", at: "2026-12-29", detector: "v2" });
    expect(mergeCoverage(long, usual)).toMatchObject({ read: 1000, oldest: "2023-02-01", newest: "2026-12-28", at: "2026-12-29", detector: "v2" });
    expect(mergeCoverage(cov({ read: 250, stopped: "unknown" }), cov({ read: 250 })).stopped).toBe("post_limit");
  });
  it("an empty answer never overwrites a real reading", () => {
    expect(mergeCoverage(cov({ read: 180, stopped: "end" }), cov({ read: 0, stopped: "end" })).read).toBe(180);
    expect(mergeCoverage(null, cov({ read: 0 })).read).toBe(0);
  });
});

/** Just enough of a database: tables of rows, range and keyset reads, updates by id, a bucket. */
function fakeDb(tables: Record<string, any[]>, opts: { missing?: string[]; maxUpload?: number; ceiling?: number } = {}) {
  const files = new Map<string, Uint8Array>(), ceiling = opts.ceiling ?? 1000;
  const from = (table: string) => {
    let rows = [...(tables[table] || [])], patch: any = null, head = false, cap = Infinity, missing = !(table in tables);
    const q: any = {
      select: (c: string, o?: any) => { head = !!o?.head; if (opts.missing?.includes(`${table}.${c}`)) missing = true; return q; },
      order: (k: string) => { rows.sort((a, b) => (a[k] < b[k] ? -1 : 1)); return q; },
      eq: (k: string, v: any) => { rows = rows.filter((r) => r[k] === v); return q; }, gt: (k: string, v: any) => { rows = rows.filter((r) => r[k] > v); return q; }, neq: (k: string, v: any) => { rows = rows.filter((r) => r[k] !== v); return q; },
      like: (k: string, v: string) => { rows = rows.filter((r) => String(r[k] ?? "").startsWith(v.replace(/%$/, ""))); return q; },
      or: (s: string) => { const tests = s.split(",").map((x) => x.split(".")); rows = rows.filter((r) => tests.some(([k, , v]) => r[k] === v)); return q; },
      in: (k: string, vs: any[]) => { rows = rows.filter((r) => vs.includes(r[k])); return q; },
      limit: (n: number) => { cap = n; return q; }, range: (a: number, b: number) => { rows = rows.slice(a, b + 1); return q; },
      update: (p: any) => { patch = p; return q; },
      then: (ok: any, no: any) => Promise.resolve(missing ? { data: null, error: { message: table in tables ? `column ${table}.new_one does not exist` : `Could not find the table 'public.${table}' in the schema cache` }, count: null } : (() => { if (patch) for (const r of rows) Object.assign(r, patch); return head ? { data: null, error: null, count: rows.length } : { data: rows.slice(0, Math.min(cap, ceiling)), error: null }; })()).then(ok, no),
    };
    return q;
  };
  return { files, client: { from, storage: { from: () => ({ upload: async (path: string, body: any) => { const bytes = body instanceof Blob ? new Uint8Array(await body.arrayBuffer()) : new Uint8Array(body); if (opts.maxUpload && bytes.length > opts.maxUpload) return { error: { message: "The object exceeded the maximum allowed size" } }; files.set(path, bytes); return { error: null }; } }) } } as any };
}
afterEach(() => { forgetFeatures(); forgetHomes(); });

describe("reading past the 1,000-row ceiling", () => {
  it("returns every row", async () => {
    const db = fakeDb({ t: Array.from({ length: 2300 }, (_, i) => ({ id: String(i).padStart(5, "0") })) });
    expect(await allRows((a, b) => db.client.from("t").select("id").order("id").range(a, b))).toHaveLength(2300);
  });
});

describe("two records, one company", () => {
  const key = (n: string) => n.toLowerCase().replace(/[^a-z0-9]/g, ""), brands = [{ key: "zorvex", name: "Zorvex (?)" }, { key: "tidewell", name: "Tidewell | Pans that last" }];
  const pair = (second_key: string, main_key: string) => ({ second_key, main_key });
  it("files the second name under the main record, by its name or, when a website renamed it, by its key", async () => {
    const homes = await brandHomes(fakeDb({ brands, brand_merges: [pair("shopzorvex", "zorvex"), pair("tidewellusa", "tidewell"), pair("a", "shopzorvex"), pair("b", "gone")] }).client, key);
    expect([...homes].sort()).toEqual([["a", "Zorvex"], ["shopzorvex", "Zorvex"], ["tidewellusa", "tidewell"]]);
  });
  it("does nothing before the table exists, and survives a loop", async () => {
    expect((await brandHomes(fakeDb({ brands }).client, key)).size).toBe(0); forgetHomes();
    expect(await brandHomes(fakeDb({ brands, brand_merges: [pair("zorvex", "tidewell"), pair("tidewell", "zorvex")] }).client, key)).toBeInstanceOf(Map);
  });
});

describe("a creator's own brand", () => {
  const at = (partnerships: any[], brands: any[]) => { const wall = partnerships.map((p) => ({ creator_id: p.creator_id, brand_id: p.brand_id, best_label: p.confidence_label, is_self_brand: brands.find((b) => b.id === p.brand_id).is_self_brand })); return fakeDb({ partnerships, brands, brand_wall_mv: wall, creators: [{ coverage: null }], content_items: [{ content_id: "x" }], detector_shadow: [{ id: 1 }] }).client; };
  const row = (creator_id: string, brand_id: string, o: any = {}) => ({ creator_id, brand_id, confidence_label: "High", status: "auto", status_reason: null, relationship: null, detector: "v1", ...o }), brand = (id: string, is_self_brand = false) => ({ id, is_self_brand, review_reason: null });
  it("is hidden for everyone only when nobody else has a deal with it", async () => {
    const brands = [brand("shop"), brand("known")], rows = [row("owner", "shop"), row("owner", "known"), row("owner", "known", { status: "confirmed" }), row("other", "known"), row("other", "shop", { confidence_label: "Low" })];
    expect(await fileOwnBrands(at(rows, brands), "owner", ["shop", "known"])).toEqual({ alone: 1, shared: 1, shown: 0 });
    expect(brands.map((b) => b.is_self_brand)).toEqual([true, false]);
    expect(rows.map((r) => `${r.brand_id} ${r.status} ${r.status_reason}`)).toEqual(["shop auto null", "known rejected own-brand", "known confirmed null", "known auto null", "shop auto null"]);
  });
  it("is shown again when the new reader finds it paying somebody else", async () => {
    const brands = [brand("label", true), brand("word", true)], rows = [row("other", "label", { detector: "v2" }), row("other", "word")];
    expect(await fileOwnBrands(at([...rows, row("owner", "label", { detector: "v2" }), row("owner", "word")], brands), "other", [])).toEqual({ alone: 0, shared: 0, shown: 1 });
    expect(brands.map((b) => b.is_self_brand)).toEqual([false, true]);
  });
  it("stays hidden when the owner is scanned and the model gives no answer", async () => {
    const brands = [brand("shop", true)], rows = [row("owner", "shop", { detector: "v2" }), row("other", "shop", { confidence_label: "Low" })];
    expect(await fileOwnBrands(at(rows, brands), "owner", [])).toEqual({ alone: 0, shared: 0, shown: 0 });
    expect(brands[0].is_self_brand).toBe(true);
  });
  it("posts come back when the model no longer takes the sponsor for the creator's own brand", async () => {
    const brands = [{ ...brand("known"), name: "Known" }, { ...brand("theirs"), name: "Theirs" }], off = { status: "rejected", status_reason: "own-brand" };
    const rows = [row("owner", "known", off), row("owner", "theirs", off), row("owner", "known", { status: "rejected", status_reason: "reviewed" }), row("other", "known", off)];
    expect(await returnOwnBrands(at(rows, brands), "owner", (name) => name === "Theirs")).toBe(1);
    expect(rows.map((r) => `${r.creator_id} ${r.brand_id} ${r.status} ${r.status_reason}`)).toEqual(["owner known auto null", "owner theirs rejected own-brand", "owner known rejected reviewed", "other known rejected own-brand"]);
  });
});

describe("retiring rows in the database", () => {
  const stored = () => Array.from({ length: 1200 }, (_, i) => ({ id: `r${String(i).padStart(4, "0")}`, creator_id: "c1", brand_id: "b1", content_id: `p${i}`, status: "auto", status_reason: null, relationship: null }));
  const base = { creators: [{ coverage: null }], brands: [{ review_reason: null }], content_items: [{ content_id: "x" }], detector_shadow: [{ id: 1 }] };
  it("works across the ceiling and says why", async () => {
    const partnerships = stored(), db = fakeDb({ ...base, partnerships });
    const r = await supersede(db.client, "c1", "v2", ["p0", "p1100"], ["b1|p0"]);
    expect(r).toEqual({ retired: 1, restored: 0, held: 0 });
    expect(partnerships[1100]).toMatchObject({ status: "rejected" }); expect(partnerships[1100].status_reason).toMatch(/^superseded:v2:\d{4}-\d\d-\d\d$/);
    expect(partnerships.filter((x) => x.status === "rejected")).toHaveLength(1);
  });
  it("refuses to wipe a history because one scan came back empty", async () => {
    const partnerships = stored(), db = fakeDb({ ...base, partnerships });
    expect(await supersede(db.client, "c1", "v2", partnerships.map((p) => p.content_id), [])).toEqual({ retired: 0, restored: 0, held: 1200 });
    expect(partnerships.every((p) => p.status === "auto")).toBe(true);
  });
  it("holds back when a detector suddenly disagrees with itself, but not when a new one replaces an old one", async () => {
    const all = (detector: string) => stored().map((r) => ({ ...r, detector })), ids = stored().map((r) => r.content_id), found = ids.slice(0, 900).map((c) => `b1|${c}`);      // a quarter not found again
    const same = all("v2"); expect(await supersede(fakeDb({ ...base, partnerships: same }).client, "c1", "v2", ids, found)).toEqual({ retired: 0, restored: 0, held: 300 }); expect(same.every((r) => r.status === "auto")).toBe(true);
    forgetFeatures(); const old = all("v1"); expect(await supersede(fakeDb({ ...base, partnerships: old }).client, "c1", "v2", ids, found)).toEqual({ retired: 300, restored: 0, held: 0 });
  });
  it("does not bring back a row a person rejected while the scan was running", async () => {
    const partnerships: any[] = [{ ...stored()[0], status: "rejected", status_reason: "superseded:v2:2026-12-01" }], db = fakeDb({ ...base, partnerships });
    const from = db.client.from; let reads = 0;
    (db.client as any).from = (t: string) => { if (t === "partnerships" && ++reads === 3) partnerships[0].status_reason = "reviewed"; return from(t); };      // a click lands between the read and the write
    await supersede(db.client, "c1", "v2", ["p0"], ["b1|p0"]);
    expect(partnerships[0]).toMatchObject({ status: "rejected", status_reason: "reviewed" });
  });
  it("does nothing until the migration is in", async () => {
    const partnerships = stored(), db = fakeDb({ ...base, partnerships }, { missing: ["partnerships.relationship"] });
    expect((await dbFeatures(db.client)).relationship).toBe(false);
    expect(await supersede(db.client, "c1", "v2", ["p1"], [])).toEqual({ retired: 0, restored: 0, held: 0 });
  });
  it("does not take a database that is slow to answer for one without the new columns", async () => {
    const db = fakeDb({ ...base, partnerships: stored() }), from = db.client.from; let down = 4;
    (db.client as any).from = (t: string) => (t === "partnerships" && down-- > 0 ? { select: () => ({ limit: async () => ({ data: null, error: { message: "fetch failed" } }) }) } : from(t));
    expect((await dbFeatures(db.client)).relationship).toBe(false);      // both tries failed: this scan does without
    await dbFeatures(db.client); expect((await dbFeatures(db.client)).relationship).toBe(true);      // and the next ones ask again
  });
  it("a scan is not saved while nobody knows what people decided, and a restart is not a missing column", async () => {
    const restarting = { from: () => ({ select: () => ({ limit: async () => ({ data: null, error: { message: "Could not query the database for the schema cache. Retrying." } }) }) }) } as any;
    await expect(dbFeatures(restarting, true)).rejects.toThrow(/did not answer/);
    const closed = fakeDb({ ...base, partnerships: stored() }), open = closed.client.from; (closed.client as any).from = (t: string) => (t === "detector_shadow" ? { select: () => ({ limit: async () => ({ data: null, error: { message: "permission denied for table detector_shadow" } }) }) } : open(t));
    expect(await dbFeatures(closed.client, true)).toMatchObject({ relationship: true, shadow: false });      // a table only a switch uses does not stop a scan
    forgetFeatures();
    const db = fakeDb({ ...base, partnerships: stored() }); expect((await dbFeatures(db.client, true)).relationship).toBe(true);
    expect((await dbFeatures(restarting, true)).relationship).toBe(true);      // known before the restart
    expect(missingColumn("Could not find the 'relationship' column of 'partnerships' in the schema cache")).toBe(true); expect(missingColumn("column partnerships.relationship does not exist")).toBe(true);
  });
});

describe("alerts that repeat on every scan", () => {
  it("are raised once", async () => {
    const alerts: any[] = [], sb = { from: () => ({ insert: async (x: any) => { alerts.push(x); return { error: null }; } }) } as any;
    for (let i = 0; i < 5; i++) await alertOnce(sb, "the same trouble", { i }); await alertOnce(sb, "another trouble");
    expect(alerts.map((a) => a.message)).toEqual(["the same trouble", "another trouble"]);
  });
});

describe("nightly backup", () => {
  const rows = Array.from({ length: 2500 }, (_, i) => ({ id: String(i).padStart(6, "0"), evidence: "sponsored by somebody ".repeat(8) }));
  const read = (files: Map<string, Uint8Array>, prefix: string) => [...files.keys()].filter((k) => k.startsWith(prefix)).sort().flatMap((k) => gunzipSync(files.get(k)!).toString().split("\n").map((l) => JSON.parse(l)));

  it("splits a table the bucket would refuse whole, and every row comes back", async () => {
    const whole = Buffer.byteLength(JSON.stringify(rows)), db = fakeDb({ partnerships: rows }, { maxUpload: whole / 4 });
    const r = await backupTable(db.client, "2026-12-29", "partnerships", 100_000);
    expect(r.error).toBeUndefined(); expect(r.rows).toBe(2500); expect(r.parts.length).toBeGreaterThan(3);
    expect(read(db.files, "2026-12-29/partnerships.").map((x) => x.id)).toEqual(rows.map((x) => x.id));
  });
  it("reports a table that did not make it instead of passing quietly", async () => {
    const db = fakeDb({ partnerships: rows }, { maxUpload: 10 });
    expect((await backupTable(db.client, "d", "partnerships")).error).toMatch(/exceeded the maximum/);
  });
  it("writes a manifest and keeps going when one table fails", async () => {
    const db = fakeDb({ brands: rows.slice(0, 3), contacts: [], partnerships: rows, creators: rows.slice(0, 5), roster_creators: [], corrections: [] });      // learned_aliases missing
    const { failed, manifest } = await backupAll(db.client, "d");
    expect(failed.map((t) => t.table)).toEqual(["learned_aliases"]); expect(manifest).toHaveLength(7);      // brand_merges comes with migration 0082: before it there is nothing to save
    expect(JSON.parse(Buffer.from(db.files.get("d/manifest.json")!).toString()).tables.find((t: any) => t.table === "partnerships").rows).toBe(2500);
  });
  it("does not call a table whole that could not be counted", async () => {
    const db = fakeDb({ brands: rows.slice(0, 3) }), from = db.client.from; (db.client as any).from = (t: string) => { const q = from(t), select = q.select; q.select = (c: string, o?: any) => (o?.head ? Promise.resolve({ count: null, error: { message: "timeout" } }) : select(c, o)); return q; };
    const r = await backupTable(db.client, "d", "brands"); expect(r.rows).toBe(3); expect(r.error).toMatch(/could not be counted/);
  });
  it("never splits a row", async () => {
    const parts: string[] = []; for await (const p of inParts((async function* () { yield [{ a: "x".repeat(50) }, { a: "y".repeat(500) }, { a: "z" }]; })(), 100)) parts.push(p.body);
    expect(parts).toHaveLength(3); for (const p of parts) for (const l of p.split("\n")) expect(() => JSON.parse(l)).not.toThrow();
  });
});
