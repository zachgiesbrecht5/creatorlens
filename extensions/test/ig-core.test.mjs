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
