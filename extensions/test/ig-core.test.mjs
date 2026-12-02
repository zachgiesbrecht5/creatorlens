// Tests for the Instagram page-reading rules (extensions/youtube/ig-core.js).
// Run: node --test extensions/test/
// No browser needed: a few lines of stand-in DOM are enough, because the rules only ever look at
// a link's href and the text written inside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const core = createRequire(import.meta.url)("../youtube/ig-core.js");

// ---- a tiny stand-in DOM -------------------------------------------------------
function node(name, attrs = {}, kids = []) {
  const n = { nodeType: 1, nodeName: name.toUpperCase(), attrs, childNodes: [], parentNode: null, getAttribute: (k) => (k in attrs ? attrs[k] : null) };
  for (const k of kids) { const c = typeof k === "string" ? { nodeType: 3, nodeName: "#text", nodeValue: k, childNodes: [], parentNode: null } : k; c.parentNode = n; n.childNodes.push(c); }
  return n;
}
const doc = {
  createTreeWalker(rootEl, what) {
    assert.equal(what, 4);
    const texts = []; (function walk(n) { for (const c of n.childNodes) { if (c.nodeType === 3) texts.push(c); else walk(c); } })(rootEl);
    let i = -1; return { nextNode: () => texts[++i] || null };
  },
};
function adopt(n) { n.ownerDocument = doc; for (const c of n.childNodes) adopt(c); return n; }
const a = (href, ...kids) => adopt(node("a", { href }, kids));
const page = (...links) => ({ querySelectorAll: () => links });

// ---- handles and paths ---------------------------------------------------------
test("cleanHandle keeps real usernames and drops Instagram's own paths", () => {
  assert.equal(core.cleanHandle("@Jane.Doe "), "jane.doe");
  assert.equal(core.cleanHandle("the_lead.lady"), "the_lead.lady");
  for (const bad of ["explore", "reels", "p", "direct", "accounts", "", "jane doe", "a".repeat(31), null, "jane/doe"]) assert.equal(core.cleanHandle(bad), null, String(bad));
});

test("handleFromPath: profiles and their tabs, nothing else", () => {
  assert.equal(core.handleFromPath("/jane.doe/"), "jane.doe");
  assert.equal(core.handleFromPath("/Jane.Doe"), "jane.doe");
  assert.equal(core.handleFromPath("/jane.doe/reels/"), "jane.doe");
  assert.equal(core.handleFromPath("/jane.doe/tagged/"), "jane.doe");
  assert.equal(core.handleFromPath("/jane.doe/followers/"), "jane.doe");
  for (const p of ["/", "/explore/", "/explore/people/", "/reels/", "/reels/Cabc123/", "/p/Cabc123/", "/reel/Cabc123/", "/direct/inbox/", "/stories/jane.doe/123/", "/jane.doe/p/Cabc123/", "/accounts/edit/"]) assert.equal(core.handleFromPath(p), null, p);
});

test("handleFromHref: only instagram.com links, query strings ignored", () => {
  assert.equal(core.handleFromHref("/jane.doe/?hl=en"), "jane.doe");
  assert.equal(core.handleFromHref("https://www.instagram.com/jane.doe/"), "jane.doe");
  assert.equal(core.handleFromHref("https://evil.example/jane.doe/"), null);
  assert.equal(core.handleFromHref("https://instagram.com.evil.example/jane.doe/"), null);
  assert.equal(core.handleFromHref("/p/Cabc/"), null);
  assert.equal(core.handleFromHref("javascript:alert(1)"), null);
  assert.equal(core.handleFromHref(""), null);
});

test("pageKind", () => {
  assert.equal(core.pageKind("/"), "home");
  assert.equal(core.pageKind("/reels/"), "reels");
  assert.equal(core.pageKind("/reels/Cabc/"), "reels");
  assert.equal(core.pageKind("/p/Cabc/"), "post");
  assert.equal(core.pageKind("/reel/Cabc/"), "post");
  assert.equal(core.pageKind("/explore/"), "explore");
  assert.equal(core.pageKind("/direct/inbox/"), "private");
  assert.equal(core.pageKind("/jane.doe/"), "profile");
  assert.equal(core.pageKind("/jane.doe/followers/"), "profile");
});

// ---- which links are a creator's name on screen ---------------------------------
test("a plain username link counts, and the marker sits on the text's own element", () => {
  const span = node("span", {}, ["jane.doe"]);
  const link = a("/jane.doe/", span);
  const hit = core.nameLink(link);
  assert.equal(hit.handle, "jane.doe");
  assert.equal(hit.anchor, span);
});

test("a verified badge inside the link does not hide the name", () => {
  const link = a("/jane.doe/", node("span", {}, ["jane.doe"]), node("svg", { "aria-label": "Verified" }, [node("title", {}, ["Verified"])]));
  assert.equal(core.nameLink(link).handle, "jane.doe");
});

test("a search row (one link holding username, full name and a count) counts", () => {
  const user = node("span", {}, ["Jane.Doe"]);
  const link = a("/jane.doe/", node("img", { alt: "jane.doe's profile picture" }), node("div", {}, [user, node("span", {}, ["Jane Doe • 48.2K followers"])]));
  const hit = core.nameLink(link);
  assert.equal(hit.handle, "jane.doe");
  assert.equal(hit.anchor, user);
});

test("@mention style text counts", () => { assert.equal(core.nameLink(a("/gymshark/", "@gymshark")).handle, "gymshark"); });

test("avatars, menu links, full-name-only links and post links do not count", () => {
  assert.equal(core.nameLink(a("/jane.doe/", node("img", { alt: "jane.doe's profile picture" }))), null);   // avatar
  assert.equal(core.nameLink(a("/zach.gies/", node("span", {}, ["Profile"]))), null);                        // side menu
  assert.equal(core.nameLink(a("/jane.doe/reels/", "Reels")), null);                                         // profile tab
  assert.equal(core.nameLink(a("/jane.doe/", "Jane Doe")), null);                                            // full name only
  assert.equal(core.nameLink(a("/p/Cabc/", "jane.doe")), null);                                              // a post
  assert.equal(core.nameLink(a("/explore/", "explore")), null);                                              // Instagram's own page
  assert.equal(core.nameLink(a("https://evil.example/jane.doe/", "jane.doe")), null);                        // off-site
  assert.equal(core.nameLink(null), null);
});

test("collectNames returns every name in page order", () => {
  const names = core.collectNames(page(a("/zach.gies/", "Profile"), a("/jane.doe/", "jane.doe"), a("/jane.doe/", node("img", {})), a("/sam_r/", "sam_r"), a("/jane.doe/", "jane.doe")));
  assert.deepEqual(names.map((n) => n.handle), ["jane.doe", "sam_r", "jane.doe"]);
});

test("worthChecking: an open post keeps the first three names (author, not the commenters)", () => {
  const names = ["author", "collab", "author", "brand", "fan1", "fan2", "author"].map((h) => ({ handle: h }));
  assert.deepEqual(core.worthChecking(names, "post", false).map((n) => n.handle), ["author", "collab", "author", "brand", "author"]);
  assert.equal(core.worthChecking(names, "reels", false).length, 7);
  assert.equal(core.worthChecking(names, "home", true).filter((n) => n.handle.startsWith("fan")).length, 0);
  assert.equal(core.worthChecking(names, "private", false).length, 0);
});

// ---- how a result reads ----------------------------------------------------------
test("summarize", () => {
  assert.deepEqual(core.summarize({ state: "ok", emails: [{ address: "j@gmail.com", kind: "gmail" }] }), { tone: "good", label: "Gmail", email: "j@gmail.com", managed: false });
  assert.equal(core.summarize({ emails: [{ address: "j@icloud.com", kind: "personal" }] }).tone, "good");
  assert.equal(core.summarize({ emails: [{ address: "hi@jane.com", kind: "own" }] }).tone, "own");
  assert.equal(core.summarize({ emails: [{ address: "j@fixated.com", kind: "other" }] }).tone, "warn");
  assert.equal(core.summarize({ emails: [{ address: "j@xmgmt.com", kind: "management" }], managed: true }).label, "Management");
  assert.equal(core.summarize({ state: "ok", emails: [] }).label, "No email in bio");
  assert.equal(core.summarize({ state: "ok", emails: [], managed: true }).label, "No email, management in bio");
  assert.equal(core.summarize({ state: "none" }).label, "Personal or private account");
  assert.equal(core.summarize(null).tone, "none");
});

test("fmtNum", () => { assert.equal(core.fmtNum(950), "950"); assert.equal(core.fmtNum(48211), "48.2K"); assert.equal(core.fmtNum(310000), "310K"); assert.equal(core.fmtNum(1340000), "1.3M"); assert.equal(core.fmtNum(null), "0"); });

// ---- how their recent posts did ---------------------------------------------------
test("reach: Reel views with the share of followers, and carousel engagement", () => {
  const r = core.reach({ followers: 9700, reach: { reels: { n: 12, avg: 14200, median: 9800 }, carousels: { n: 8, likes: 410, comments: 12 } } });
  assert.deepEqual(r.reels, { label: "12 Reels", main: "14.2K avg views", rest: "9.8K median", tip: "14.2K avg views per Reel" });
  assert.equal(r.ratio.label, "146% of followers");
  assert.equal(r.ratio.strong, true);
  assert.equal(r.ratio.skewed, false);
  assert.deepEqual(r.carousels, { label: "8 carousels", main: "avg 410 likes", rest: "12 comments" });
});

test("reach: below 30% of followers is not flagged", () => {
  const r = core.reach({ followers: 100000, reach: { reels: { n: 10, avg: 12000, median: 11000 }, carousels: null } });
  assert.equal(r.ratio.label, "12% of followers");
  assert.equal(r.ratio.strong, false);
  assert.equal(r.ratio.skewed, false);
  assert.equal(r.carousels, null);
});

test("reach: exactly 30% counts (100K followers averaging 30K views)", () => {
  const r = core.reach({ followers: 100000, reach: { reels: { n: 12, avg: 30000, median: 30000 }, carousels: null } });
  assert.equal(r.ratio.strong, true);
  assert.equal(r.ratio.label, "30% of followers");
});

test("reach: one viral Reel cannot turn the flag green", () => {
  const r = core.reach({ followers: 50000, reach: { reels: { n: 12, avg: 52000, median: 3000 }, carousels: null } });
  assert.equal(r.ratio.strong, false);
  assert.equal(r.ratio.skewed, true);
  assert.equal(r.ratio.label, "104% avg · 6% median");
});

test("reach: fewer than three Reels is never flagged either way", () => {
  const r = core.reach({ followers: 1000, reach: { reels: { n: 2, avg: 90000, median: 90000 }, carousels: null } });
  assert.equal(r.ratio.strong, false);
  assert.equal(r.ratio.skewed, false);
  assert.equal(r.ratio.label, "90x followers");
  assert.deepEqual(core.reach({ followers: 1000, reach: { reels: { n: 1, avg: 500, median: 500 }, carousels: null } }).reels, { label: "1 Reel", main: "500 views", rest: "", tip: "500 views on their 1 recent Reel" });
});

test("reach: hidden likes, a single carousel, missing followers, and nothing known", () => {
  assert.deepEqual(core.reach({ followers: 5000, reach: { reels: null, carousels: { n: 1, likes: null, comments: 30 } } }).carousels, { label: "1 carousel", main: "likes hidden", rest: "30 comments" });
  assert.equal(core.reach({ followers: 0, reach: { reels: { n: 5, avg: 100, median: 90 }, carousels: null } }).ratio, null);
  assert.deepEqual(core.reach({ followers: 5000, reach: null }), { reels: null, ratio: null, carousels: null });
  assert.deepEqual(core.reach({ followers: 5000, reach: { reels: null, carousels: null } }), { reels: null, ratio: null, carousels: null });
  assert.deepEqual(core.reach(null), { reels: null, ratio: null, carousels: null });
});

test("reach: carousel wording says avg once, and copes with hidden likes or no comment counts", () => {
  const car = (c) => core.reach({ followers: 5000, reach: { reels: null, carousels: c } }).carousels;
  assert.deepEqual(car({ n: 3, likes: null, comments: 44 }), { label: "3 carousels", main: "likes hidden", rest: "avg 44 comments" });
  assert.deepEqual(car({ n: 1, likes: 950, comments: 21 }), { label: "1 carousel", main: "950 likes", rest: "21 comments" });
  assert.deepEqual(car({ n: 4, likes: 12400, comments: null }), { label: "4 carousels", main: "avg 12.4K likes", rest: "" });
  assert.deepEqual(car({ n: 2, likes: null, comments: null }), { label: "2 carousels", main: "likes hidden", rest: "" });
  assert.equal(car({ n: 0, likes: null, comments: null }), null);
});
