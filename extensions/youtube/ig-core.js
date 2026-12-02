// Sponsorprint on Instagram: the page-reading rules, kept in one small file with no side effects
// so they can be tested on their own (extensions/test/ig-core.test.mjs).
//
// What this is allowed to read, and nothing more:
//   - the address bar (which profile is open)
//   - creator usernames that are visibly written on the screen as links
// It never reads posts, captions, counts, labels or anything Instagram keeps in page data,
// and it never asks Instagram for anything. Bios come from Sponsorprint's server.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.__spIgCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  // First URL segments that are Instagram's own pages, never a profile.
  const RESERVED = new Set(["p", "reel", "reels", "tv", "explore", "stories", "accounts", "about", "developer", "legal", "direct", "web", "embed", "api", "graphql", "static", "oauth", "session", "login", "signup", "challenge", "emails", "press", "privacy", "terms", "help", "directory", "topics", "locations", "tags", "ar", "your_activity", "notifications", "qr", "archive", "create", "fragment", "data", "ads", "business", "blog", "lite", "download", "invites", "nametag", "settings", "saved", "meta", "threads", "www"]);
  // Tabs under a profile: /jane/reels/ is still Jane's profile.
  const PROFILE_TABS = new Set(["", "reels", "tagged", "feed", "guides", "channel", "reposts", "saved", "followers", "following"]);
  const HANDLE = /^[a-z0-9._]{1,30}$/;

  /** "@Jane.Doe " -> "jane.doe", or null when it cannot be a username. */
  function cleanHandle(raw) {
    let s = String(raw == null ? "" : raw).trim();
    try { s = decodeURIComponent(s); } catch (e) { /* keep as written */ }
    s = s.replace(/^@/, "").toLowerCase();
    return HANDLE.test(s) && !RESERVED.has(s) ? s : null;
  }

  function segments(pathname) { return String(pathname || "").split("/").filter(Boolean); }

  /** The profile a path belongs to: "/jane/" and "/jane/reels/" -> "jane"; "/p/abc/", "/explore/" -> null. */
  function handleFromPath(pathname) {
    const seg = segments(pathname);
    if (!seg.length || seg.length > 2) return null;
    if (!PROFILE_TABS.has((seg[1] || "").toLowerCase())) return null;
    return cleanHandle(seg[0]);
  }

  /** Same, for a link. Only instagram.com links count. */
  function handleFromHref(href, base) {
    let u;
    try { u = new URL(String(href || ""), base || "https://www.instagram.com/"); } catch (e) { return null; }
    if (!/(^|\.)instagram\.com$/i.test(u.hostname)) return null;
    return handleFromPath(u.pathname);
  }

  /** Which kind of page is this? Decides how many names are worth checking. */
  function pageKind(pathname) {
    const seg = segments(pathname);
    const first = (seg[0] || "").toLowerCase();
    if (!first) return "home";
    if (first === "reels") return "reels";
    if (first === "p" || first === "reel" || first === "tv") return "post";
    if (first === "explore") return "explore";
    if (first === "direct" || first === "accounts" || first === "stories") return "private";
    return handleFromPath(pathname) ? "profile" : "other";
  }

  /** The text a person sees inside an element, leaving out icons (an svg <title> such as "Verified"). */
  function visibleTextNodes(el) {
    const out = [];
    const doc = el.ownerDocument;
    const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      let p = n.parentNode, skip = false;
      while (p && p !== el) { const tag = (p.nodeName || "").toLowerCase(); if (tag === "svg" || tag === "title" || tag === "script" || tag === "style") { skip = true; break; } p = p.parentNode; }
      if (!skip && n.nodeValue && n.nodeValue.trim()) out.push(n);
    }
    return out;
  }

  /**
   * Is this link a creator's name written on the screen? It is when the link goes to a profile and
   * some visible piece of text inside it is exactly that username. That rules out avatars, menu
   * links ("Profile", "Reels") and full-name-only links. Returns { handle, anchor } where anchor is
   * the element holding the username text (so a marker can sit right beside it), or null.
   */
  function nameLink(a, base) {
    if (!a || !a.getAttribute) return null;
    const handle = handleFromHref(a.getAttribute("href"), base);
    if (!handle) return null;
    for (const t of visibleTextNodes(a)) {
      const said = t.nodeValue.trim().replace(/^@/, "").toLowerCase();
      if (said === handle) return { handle, anchor: t.parentNode && t.parentNode.nodeType === 1 ? t.parentNode : a };
    }
    return null;
  }

  /**
   * Every creator name on the page, in page order, one entry per place it appears.
   * `scope` narrows it to an open post (a dialog) when there is one.
   */
  function collectNames(doc, base) {
    const out = [];
    const links = doc.querySelectorAll('a[href]');
    for (const a of links) { const hit = nameLink(a, base); if (hit) out.push({ handle: hit.handle, anchor: hit.anchor, link: a }); }
    return out;
  }

  /**
   * Which of the names found are worth a lookup on this kind of page.
   * An open post lists its author first and then everyone who commented: checking commenters would
   * burn the hourly budget on people who are not creators, so only the first few names count there.
   */
  function worthChecking(names, kind, insideDialog) {
    const limit = insideDialog || kind === "post" ? 3 : kind === "private" ? 0 : Infinity;
    const seen = new Set(); const out = [];
    for (const n of names) {
      if (!seen.has(n.handle)) { if (seen.size >= limit) continue; seen.add(n.handle); }
      out.push(n);
    }
    return out;
  }

  /** "48.2K", "1.3M". */
  function fmtNum(n) {
    n = Number(n) || 0;
    return n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K` : String(n);
  }

  /** How a result reads at a glance. tone: good (their own mailbox), own (their own domain), warn (a company or a manager), none. */
  function summarize(r) {
    const emails = (r && r.emails) || [];
    const best = emails[0] || null;
    const managed = !!(r && r.managed);
    if (!best) return { tone: "none", label: r && r.state === "none" ? "Personal or private account" : managed ? "No email, management in bio" : "No email in bio", email: null, managed };
    const label = { gmail: "Gmail", personal: "Personal email", own: "Own domain", other: "Company email", management: "Management" }[best.kind] || "Email";
    const tone = best.kind === "gmail" || best.kind === "personal" ? "good" : best.kind === "own" ? "own" : "warn";
    return { tone, label, email: best.address, managed };
  }

  // Average Reel views at least this share of followers reads as healthy reach: the same bar
  // Rootfor uses on YouTube (100K subscribers should average 30K views). Needs three Reels to count.
  const STRONG_RATIO = 0.3;
  const STRONG_MIN_REELS = 3;

  /**
   * How a creator's recent posts did, as the card shows it. Numbers come from Sponsorprint
   * (Instagram's official lookup); Instagram reports views for Reels only, so carousels get
   * likes and comments. Each part is null when there is nothing to show.
   *   reels:     { label: "12 Reels", main: "14.2K avg views", rest: "9.8K median", tip: "14.2K avg views per Reel" }
   *   ratio:     { label: "146% of followers", strong: true, skewed: false }
   *              strong: average AND median views are both at least 30% of followers (three Reels or more).
   *              skewed: the average clears 30% but the median does not, so one or two Reels carry it.
   *   carousels: { label: "8 carousels", main: "avg 410 likes", rest: "12 comments" }
   * The label says how many posts the numbers cover; rest is "" when there is nothing more to say.
   */
  function reach(r) {
    const out = { reels: null, ratio: null, carousels: null };
    const x = r && r.reach;
    if (!x) return out;
    const re = x.reels;
    if (re && re.n > 0) {
      out.reels = re.n === 1
        ? { label: "1 Reel", main: `${fmtNum(re.avg)} views`, rest: "", tip: `${fmtNum(re.avg)} views on their 1 recent Reel` }
        : { label: `${re.n} Reels`, main: `${fmtNum(re.avg)} avg views`, rest: `${fmtNum(re.median)} median`, tip: `${fmtNum(re.avg)} avg views per Reel` };
      const followers = Number(r.followers) || 0;
      if (followers > 0) {
        const share = (v) => (v >= 10 ? `${Math.round(v)}x` : `${Math.round(v * 100)}%`);
        const ratio = re.avg / followers; const typical = re.median / followers;
        const enough = re.n >= STRONG_MIN_REELS;
        const strong = enough && ratio >= STRONG_RATIO && typical >= STRONG_RATIO;
        const skewed = enough && ratio >= STRONG_RATIO && typical < STRONG_RATIO;
        out.ratio = { value: ratio, typical, strong, skewed, label: skewed ? `${share(ratio)} avg · ${share(typical)} median` : ratio >= 10 ? `${share(ratio)} followers` : `${share(ratio)} of followers` };
      }
    }
    const ca = x.carousels;
    if (ca && ca.n > 0) {
      const one = ca.n === 1; const avg = one ? "" : "avg ";
      const comments = ca.comments == null ? "" : `${fmtNum(ca.comments)} comments`;
      out.carousels = {
        label: one ? "1 carousel" : `${ca.n} carousels`,
        main: ca.likes == null ? "likes hidden" : `${avg}${fmtNum(ca.likes)} likes`,
        // "avg" is said once, on whichever number comes first
        rest: comments && ca.likes == null ? `${avg}${comments}` : comments,
      };
    }
    return out;
  }

  return { RESERVED, cleanHandle, handleFromPath, handleFromHref, pageKind, visibleTextNodes, nameLink, collectNames, worthChecking, fmtNum, summarize, reach, STRONG_RATIO };
});
