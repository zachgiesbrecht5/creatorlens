// YouTube detection, second engine. Runs only when the worker is told to (YT_DETECTOR=v2).
//
// What it changes against youtube.ts, each one a defect seen in production data:
//   - links are parsed as whole hosts. "go.corsair.com" used to be read as "go.co" + "rsair.com" and stored as "Rsair"
//   - an affiliate-network link names its merchant: bestbuy.7tiv.net is Best Buy, not "7tiv"
//   - a name stops at the end of its sentence: "by Gametime. Download the app" is Gametime, not "Gametime Download"
//   - "not sponsored by any service provider" is a denial, not a deal
//   - a company that is usually a platform (Google, LinkedIn, Epidemic Sound) counts when the text says it sponsored
//   - gifts are gifts, and music or footage credits are neither
//   - YouTube's own paid-promotion flag is used when the caller supplies it
//
// Pure: title, description, tags and the flag in; findings out.

import { JUNK_DOMAINS } from "./aliases";
import { COMMON_WORD_BRANDS, HOUSEHOLD, isNotABrand, isPerson, isWord, MARKED_PAID, nameKey } from "./brand-names";
import { foreignAds, isActivity, isSlogan, japaneseSponsor, plainLetters } from "./disclosure";
import { PLACES } from "./places";
import { getAliases, lookupAlias } from "./registry";
import type { Relationship } from "./relationship";
import { isMassSponsor, isSelfRef, normalizeBrandName, type Detection, type SelfKeys, type VideoInput } from "./youtube";

export interface VideoInputV2 extends VideoInput {
  /** videos.list paidProductPlacementDetails.hasPaidProductPlacement. null or undefined: not read. */
  paidFlag?: boolean | null;
  /** The channel's name, so its own shop is not read as a sponsor. */
  channelTitle?: string;
}
export interface DetectionV2 extends Detection {
  relationship: Relationship;
  /** A person should look: something commercial is certain, the brand or the kind of deal is not. */
  review: boolean;
  /** Where the brand came from, strongest first. */
  sources: string[];
}
/** Same placeholder the Instagram detector stores, so every screen already knows how to treat it. */
export const UNKNOWN_BRAND = "(unknown - check post)";

const norm = nameKey;

// ── links ──────────────────────────────────────────────────────

const LINK_RE = /(?:https?:\/\/(?:www\.)?((?:[a-z0-9-]+\.)+[a-z]{2,12})|(?<![\w@.-])((?:[a-z0-9-]+\.)+(?:com|co|io|org|net|ai|app|gg|dev|shop|store|tv|health|club)(?:\.[a-z]{2})?)(?![\w-]|\.[a-z]))((?:\/|\?)[^\s"'<>)\]]*)?/gi;
/** Networks that put the merchant in the subdomain: merchant.network.tld */
const NETWORKS = new Set("pxf.io sjv.io evyy.net audw.net go2cloud.org 7eer.net ojrq.net njih.net vzew.net 7tiv.net 58dp.net a9yw.net qvig.net uikc.net i3zp.net gqco.net rfrl.co yt.link mention-me.com refr.cc superfiliate.com myshopify.com onelink.me".split(" "));
/** Impact hands merchants throwaway domains like 58dp.net: four to seven letters and digits, .net */
const OPAQUE_NET = /^(?=[a-z]*\d)[a-z0-9]{4,7}\.net$/;
const NOT_A_MERCHANT = /^(?:www|imp|s|a|c|e|i|l|m|r|t|go|goto|get|try|join|use|click|clicks|track|trk|link|links|shop|store|app|web|partners?|affiliates?|aff|refer|referral|ref|us|uk|ca|de|eu|jp|au|en|fr)$/;
/** Links that hide where they go. Whoever is named on the line may be the brand; the link itself never is. */
const HIDDEN = new Set(("bit.ly geni.us amzn.to a.co amzn.com lvnta.com awin1.com shopltk.com ltk.com liketoknow.it liketk.it shopmy.us shopmyshelf.us howl.me howl.link rstyle.me shareasale.com linksynergy.com prf.hn dpbolvw.net jdoqocy.com anrdoezrs.net tkqlhce.com kqzyfj.com tidd.ly tinyurl.com cutt.ly rebrand.ly short.io smarturl.it fanlink.to hyperurl.co lnk.to linktr.ee beacons.ai stan.store kit.co whaee.com pntra.com pntrs.com pntrac.com avantlink.com grsm.io rfer.us mavely.app magik.ly t.co goo.gl ow.ly buff.ly app.link r10.to rakuten.co.jp urlgeni.us clnk.in invol.co shope.ee vpbk.com partnerlinks.io partnerstack.com impact.com tapfiliate.com " +
  "s.gy t.ly is.gd v.gd rb.gy shorturl.at tiny.cc dub.sh amzn.asia amzn.eu adbl.co spoti.fi apple.co a8.net moshimo.com valuecommerce.com blossomlink.me").split(" "));
/** Where things are bought. In a paid video the shop is not the one paying, unless the text says so. */
const SHOPS = new Set("bestbuy walmart target costco homedepot lowes wayfair newegg bhphotovideo microcenter jbhifi harveynorman officeworks thegoodguys bigw kmart argos currys johnlewis mediamarkt saturn otto fnac darty boulanger coolblue bol elcorteingles croma flipkart lazada shopee rakuten yodobashi biccamera sephora ulta nordstrom macys kohls amazon ebay etsy aliexpress".split(" "));
/** Words that only say "a link", on their own domain or in front of a company's: link.amazon, go.link */
const PLUMBING = /^(?:links?|lnk|url|urls|go|goto|get|ref|refer|click|out|redirect|site|website|page|web|www\d?|apps?|stores?|shops?|items?|products?|codes?|deals?|offers?|promo|videos?|content|posts?|brands?|partners?|creators?|example|info|online|here|start|my|the)$/;
const ENDINGS = /^(?:com|co|io|org|net|ai|app|gg|dev|shop|store|tv|health|club|me|fm|so|bot|xyz|info|biz|us|uk|ca|eu|de|fr|au|jp|in|it|es|nl|se|no|dk|fi|pl|ch|at|be|nz|br|mx|online|site|tech|cloud|live|life|world|space|website|today|link|page|studio|agency|media|digital|design|fit|care|pet|dog|coffee|wine|beer|games?|run|bike|golf|ski|yoga|money|finance|academy|school|education|email|news|blog|gov|edu|ly|to|gl|gy|cc|sh|im|is|la|ws|pro|one|plus)$/;
/** Short addresses a company runs for itself. */
const OWN_SHORT: Record<string, string> = { "do.co": "DigitalOcean", "jb.gg": "JetBrains", "ro.co": "Ro", "ntn.so": "Notion", "aka.ms": "Microsoft", "g.co": "Google", "hubs.ly": "HubSpot", "hubs.li": "HubSpot", "hubs.la": "HubSpot" };
/** Places creators live, not companies paying them. A plain link here says nothing. */
const PLATFORM = new Set("youtube youtu instagram tiktok facebook fb twitter x threads pinterest reddit snapchat linkedin patreon spotify twitch discord streamlabs streamelements paypal venmo cash ko-fi buymeacoffee gmail google apple amazon soundcloud bandcamp github gitlab itch blogspot wordpress medium substack wikipedia wikimedia creativecommons imdb eventbrite gofundme teespring spri redbubble telegram whatsapp steamcommunity steampowered archive dropbox notion-static carrd bio flodesk mailchi typeform podfollow anchor buzzsprout acast podbean libsyn omnystudio twimg ytimg vimeo dailymotion tumblr weebly wixsite godaddysites sites docs forms".split(" "));
const JUNK = new Set(JUNK_DOMAINS.map(norm));
/** Plumbing words: not a company even inside "sponsored by". */
const NEVER = new Set("youtube youtu gmail hotmail icloud aol mailto javascript static cdn assets media content upload image embed player widget tracking analytics share plugin bit bitly goo amzn tinyurl linktr linktree commons creativecommons wikimedia wikipedia rootfor rootforgroup https http www com".split(" "));

export interface LinkRead { brand: string | null; affiliate: boolean; hidden: boolean; platform: boolean; host: string; path: string; at: number; end: number }

/** "uk.holy.com" -> root "holy", domain "holy.com"; "aulakeyboard.co.jp" -> root "aulakeyboard" */
export function rootOf(host: string): { root: string; domain: string; sub: string } {
  const l = host.toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  const two = l.length >= 3 && l[l.length - 1].length === 2 && /^(?:co|com|org|net|ac|gov|ne|or|go|edu)$/.test(l[l.length - 2]) ? 3 : 2;
  const cut = Math.max(0, l.length - two);
  return { root: l[cut] || "", domain: l.slice(cut).join("."), sub: l.slice(0, cut).join(".") };
}

/** A domain label as the brand people know: aliases first, then without "get", "try", "drink" and friends. */
export function brandFromLabel(label: string, tld = ""): string {
  let l = String(label || "").toLowerCase().replace(/^-+|-+$/g, "");
  // "boot.dev", "granola.ai": with a plain word in front, the ending is part of the name
  if (tld && /^(?:dev|ai|gg|fm|tv|app|so|bot|club|health)$/.test(tld)) { const full = lookupAlias(`${l}.${tld}`) || lookupAlias(norm(l + tld)); if (full) return full; if (!lookupAlias(l) && isWord(l)) return `${l.charAt(0).toUpperCase()}${l.slice(1)}.${tld}`; }
  const direct = HOUSEHOLD[norm(l)] || lookupAlias(l) || lookupAlias(norm(l)); if (direct) return direct;
  if (PLUMBING.test(l)) return "";                                                                 // "link.something" names nobody
  if (tld && isNotABrand(l)) return /^(?:com|co|ai|io|org|net|app)$/.test(tld) ? `${l.charAt(0).toUpperCase()}${l.slice(1)}.${tld}` : "";            // monday.com is a company, "Monday" is a day
  if (/^shop[a-z]{5,}$/.test(l) && l !== "shopify") l = l.slice(4);
  l = l.replace(/-(?:germany|usa|us|uk|canada|europe|eu|au|japan|india|vietnam|global|products?)$/, "");
  const again = lookupAlias(l) || lookupAlias(norm(l)); if (again) return again;
  const bare = norm(l).replace(/(?:creators?|official|usa|shop|store|hq|app|vietnam|germany|japan|india|europe|global|cn|uk|products?)$/, "").replace(/^(?:get|try|join|use|shop|drink|eat|wear|buy|hello|weare|my|go|the)/, "");
  if (bare.length >= 3 && bare !== norm(l)) { const a = lookupAlias(bare); if (a) return a; }
  return normalizeBrandName(l.replace(/-/g, " ").replace(/ (?:creators?|shop|store|official)$/, ""));
}

export function readLinks(text: string): LinkRead[] {
  const out: LinkRead[] = [];
  for (const m of String(text || "").matchAll(LINK_RE)) {
    const host = (m[1] || m[2] || "").toLowerCase(), path = m[3] || "";
    const { root, domain, sub } = rootOf(host);
    if (!root || /^\d+$/.test(root) || !domain.includes(".")) continue;                             // an address cut off halfway names nobody
    const base = { host, path, at: m.index!, end: m.index! + m[0].length }, ending = domain.split(".").pop() || "";
    if (!ENDINGS.test(ending) && lookupAlias(ending)) { const owner = lookupAlias(ending)!; out.push({ ...base, brand: owner, affiliate: false, hidden: false, platform: PLATFORM.has(ending) || JUNK.has(ending) }); continue; }      // link.amazon, about.google: the company owns the ending
    if (/^(?:gov|edu|mil)$/.test(ending) || /\.(?:gov|edu|ac)\.[a-z]{2}$/.test(host)) { out.push({ ...base, brand: null, affiliate: false, hidden: false, platform: true }); continue; }
    if (OWN_SHORT[domain]) { out.push({ ...base, brand: OWN_SHORT[domain], affiliate: false, hidden: false, platform: domain === "g.co" }); continue; }
    if (root.length <= 2 && ending !== "com" && !HIDDEN.has(domain) && !NETWORKS.has(domain) && !lookupAlias(domain) && !lookupAlias(root)) { out.push({ ...base, brand: null, affiliate: false, hidden: true, platform: false }); continue; }      // two letters and a dot: a link shortener
    const first = sub.split(".").pop() || "";
    if (NETWORKS.has(domain) || (OPAQUE_NET.test(domain) && sub)) {
      const ok = first.length >= 3 && !NOT_A_MERCHANT.test(first) && !(domain === "onelink.me" && first.length < 6 && !lookupAlias(first));
      out.push({ ...base, brand: ok ? brandFromLabel(first) : null, affiliate: domain !== "myshopify.com" && domain !== "yt.link", hidden: !ok, platform: false }); continue;
    }
    if (domain === "snwbl.io") { const seg = path.split("/")[1] || ""; out.push({ ...base, brand: seg.length >= 3 ? brandFromLabel(seg) : null, affiliate: true, hidden: seg.length < 3, platform: false }); continue; }   // the merchant is the first folder
    if (HIDDEN.has(domain)) {
      // awin and friends carry the destination in the address
      const dest = decodeURIComponentSafe(path.match(/[?&](?:ued|u|url|murl|dest)=(https?[^&]+)/i)?.[1] || "");
      const inner = dest ? readLinks(dest)[0] : undefined;
      out.push({ ...base, brand: inner && !inner.platform ? inner.brand : null, affiliate: !/^(?:linktr\.ee|beacons\.ai|stan\.store|t\.co)$/.test(domain), hidden: !(inner && inner.brand), platform: false }); continue;
    }
    if (/^(?:kickstarter|indiegogo|gofundme|backerkit)$/.test(root)) {
      const slug = path.match(/\/projects\/(?:[^/?]+\/)?([a-z0-9-]{3,})/i)?.[1] || ""; const words = slug.split("-").filter((w) => /[a-z]/i.test(w)).slice(0, 4).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
      out.push({ ...base, brand: words ? known(words) || words : null, affiliate: false, hidden: !words, platform: !words }); continue;
    }
    const platform = PLATFORM.has(root) || JUNK.has(norm(root));
    const store = SHOPS.has(root) ? path.match(/\/(?:pages|brands?|collections|shop|stores?|c)\/([a-z][a-z0-9-]{2,24})(?=[/?#]|$)/i)?.[1] : undefined, sold = store && lookupAlias(store.toLowerCase()) || store && lookupAlias(norm(store));
    const named = sold || brandFromLabel(root, domain.slice(root.length + 1));                       // jbhifi.com.au/pages/govee is a page about Govee
    if (!named) { out.push({ ...base, brand: null, affiliate: false, hidden: true, platform }); continue; }
    out.push({ ...base, brand: named, affiliate: /[?&](?:ref|aff|affid|affiliate|irclickid|rfsn|sca_ref|via|fpr|pscd|afp|bg_ref|coupon)=/i.test(path), hidden: false, platform });
  }
  return out;
}
function decodeURIComponentSafe(s: string): string { try { return decodeURIComponent(s); } catch { return s; } }

// ── names inside sentences ─────────────────────────────────────

const STOP = /\s(?:and|or|for|to|with|by|in|on|at|the|is|are|was|has|have|our|my|your|their|below|above|using|via|link|get|who|which|that|this|so|we|you|i|it|if|when|while|because|where|please|check|click|use|visit|head|go|grab|save|start|sign|download|learn|try|shop|subscribe|join|become|follow|watch|see|all|no|new|now|today|available|exclusive|thanks|thank|as|but|also|plus|from|of|here|there|they|he|she|its|it's|i'm|be|sent|made|provided|sponsored|sponsor|sponsoring|supporting|partnered)(?=\s|$)/i;
const ABBREV = /\b(?:dr|mr|mrs|ms|st|jr|sr|no|vs|inc|co|ltd|u\.s)\.$/i;

const known = (s: string): string | undefined => HOUSEHOLD[norm(s)] || lookupAlias(s.toLowerCase().trim()) || lookupAlias(norm(s));
/** Second words that belong to the name rather than to the sentence: "Trade Coffee", "Uber Eats". */
export const EXTENDS = /^(?:&|coffee|tea|health|frames?|eats|rewards|tires?|eyewear|money|fit|foods?|kitchen|skin|beauty|cosmetics|wear|apparel|clothing|audio|music|games?|gaming|studios?|labs?|tech|technologies|electronics|bank|card|insurance|mobile|motors?|home|mattress|sleep|pet|pets|nutrition|golf|bikes?|ebikes?|energy|water|wine|beer|club|co|company|group|usa|canada|canadian|uk|tv|plus|pro|ai|io|vpn|one|max|air|parts|tools?|supply|outdoors?|sports?|fantasy|sportsbook|casino|photos?|cloud|workspace|ads|play|store|surface|copilot|legion|rog|solix|soundcore|design|network|blue|light|lite|ultra|zero|dry|export|original|research|gx|neon|f-150)$/i;

/** The company names at the start of `tail`, the text that follows "sponsored by". Empty when it is ordinary language. */
export function readNames(tail: string, max = 3, list = false): string[] {
  let t = String(tail || "").replace(/^[\s"'“‘(\[*_:–—-]+/, "");
  t = t.replace(/^(?:(?:our|my|the|this|today['’]?s|these|those|your)\s+)?(?:(?:amazing|awesome|lovely|wonderful|good|great|new|long-?time|friends?|folks|people|team|guys|gang|crew)\s+)*(?:(?:over\s+)?(?:at|from|behind)\s+)?/i, (x) => (/\b(?:friends?|folks|people|team|guys|gang|crew)\b/i.test(x) || /^(?:the)\s+$/i.test(x) ? "" : x));
  if (/^(?:Rep|Sen|Gov|Hon|Prof)\.\s/.test(t)) return [];                                   // "Sponsor: Rep. John Smith"
  const link = readLinks(t.slice(0, 160))[0];
  if (link && link.at <= 1) return link.brand && !link.hidden ? [link.brand] : [];
  // end of the sentence, the line, or anything that is not part of a name
  let end = t.length;
  for (const m of t.matchAll(/\n|[,;:|()\[\]"“”!?*#@•→►▶➡️👉–—]|\s-\s|\.(?=\s|$)|\s(?=https?:|www\.)/gu)) { if (m[0] === "." && ABBREV.test(t.slice(0, m.index! + 1))) continue; if (list && m[0] === ",") continue; end = m.index!; break; }
  const clipped = t.slice(0, end); const after = t.slice(end);
  let part = clipped.trim();
  if (/^:\d{2}/.test(after)) part = part.replace(/\s\d{1,2}$/, "");                       // "Quince 01:23" is a chapter time
  const out: string[] = [];
  const pieces = part.split(list ? /\s*,\s*(?:and\s+|&\s+)?|\s+(?:and|&|\+)\s+/i : /\s+(?:and|&|\+|x)\s+/i);
  for (let i = 0; i < pieces.length && out.length < max; i++) {
    // "Black & Decker", "Johnson & Johnson": one company when the whole thing is known
    if (i + 1 < pieces.length) { const both = part.match(new RegExp(escapeRe(pieces[i]) + "\\s+(?:and|&|\\+|x)\\s+" + escapeRe(pieces[i + 1]), "i"))?.[0]; const k = both && known(both); if (k) { out.push(k); i++; continue; } }
    if (i === 0 && pieces.length === 2 && /\s&\s/.test(part) && /^[A-Z][\w'’]*$/.test(pieces[0]) && /^[A-Z][\w'’]*$/.test(pieces[1]) && !known(pieces[0]) && !known(pieces[1])) return [`${pieces[0]} & ${pieces[1]}`];   // "Magic & Miracles"
    const n = oneName(pieces[i], i > 0); if (!n) { if (i === 0) return []; break; }
    if (!out.includes(n)) out.push(n);
  }
  return out;
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where the sentence takes over from the name. "of" and "New" belong to the name when capitals stand on both sides:
 *  "Rise of Kingdoms", "Southern New Hampshire University", but not "Gametime New app". */
function endOfName(s: string): number {
  for (let from = 0; from < s.length;) {
    const m = s.slice(from).match(STOP); if (!m) return -1;
    const at = from + m.index!, word = m[0].trim(), rest = s.slice(at + m[0].length).trim();
    const joins = (word === "of" && /^(?:the\s+)?[A-Z]/.test(rest)) || (word === "New" && /^(?:Hampshire|York|Jersey|Mexico|England|Zealand|Orleans|Balance|Era|Relic|World|Holland|Day)\b/.test(rest));
    if (!joins || !/[A-Z0-9]\S*$/.test(s.slice(0, at))) return at;
    from = at + m[0].length;
  }
  return -1;
}

function oneName(raw: string, second: boolean): string {
  let s = raw.trim().replace(/[™®©]/g, "").replace(/\s+/g, " ");
  if (/['’]s\s+[a-z]/.test(s)) return "";                                                  // "Cash App's bank partner", "America's favorite brand": not naming the owner
  if (!s) return "";
  if (/^[a-z0-9-]+\.(?:com|co|io|org|net|ai|app|gg|dev|tv|shop|store|so|health)$/i.test(s)) return isNotABrand(s) ? "" : known(s) || brandFromLabel(rootOf(s).root, rootOf(s).domain.slice(rootOf(s).root.length + 1));
  if (/^nothing\b/.test(s)) return "";                                                      // "sponsored by nothing"
  for (let n = Math.min(6, s.split(" ").length); n >= 2; n--) { const k = known(s.split(" ").slice(0, n).join(" ")); if (k && n > 2 || k && STOP.test(" " + s.split(" ").slice(1, n).join(" ") + " ")) return k!; }      // "Call of Duty" whole, before "of" can end the name
  const cut = endOfName(s); if (cut > 0) s = s.slice(0, cut);
  const w = s.split(" ").filter(Boolean).slice(0, 6); if (!w.length) return "";
  const whole = known(w.join(" ")); if (whole) return whole;
  for (let n = w.length - 1; n >= 1; n--) { const k = known(w.slice(0, n).join(" ")); if (k && !(n === 1 && COMMON_WORD_BRANDS.has(w[0].toLowerCase()) && /^[A-Z]/.test(w[1]))) return EXTENDS.test(w[n]) && /^[A-Z&]/.test(w[n]) ? tidy(w.slice(0, n + 1)) : k; }
  const lead = /^[A-Z0-9]/.test(w[0]);
  if (second && !lead) return "";                                                        // "... and more": only a capitalised second name counts
  let n = 1;
  if (lead) while (n < w.length && n < 5 && (/^[A-Z0-9&]/.test(w[n]) || (w[n] === "of" || w[n] === "the" && w[n - 1] === "of") && /^(?:the|[A-Z])/.test(w[n + 1] || ""))) n++;                // capitals run
  else while (n < w.length && n < 3 && !isWord(w[n])) n++;
  if (n > 1 && /^(?:japan|usa|us|uk|canada|australia|europe|germany|france|india|korea|official|global)$/i.test(w[n - 1])) n--;
  const name = w.slice(0, n).join(" ").replace(/[.\-&]+$/, "");
  if (!lead && isWord(w[0])) return "";                                                   // "sponsored by viewers like you"
  if (norm(name).length < 2 || name.length > 40 || isNotABrand(name) || NEVER.has(norm(name))) return "";
  return tidy(name.split(" "));
}
const tidy = (w: string[]) => { const s = w.join(" "); return known(s) || (/[A-Z]/.test(s) ? s : normalizeBrandName(s)); };

// ── what the text says about money ─────────────────────────────

type Kind = "paid" | "partner" | "gifted" | "affiliate" | "tag" | "link";
const NEGATED = /\b(?:not|isn['’]?t|wasn['’]?t|aren['’]?t|weren['’]?t|never|no longer|neither|nor|without)\b[^.!?\n]{0,45}?\b(?:sponsor\w*|paid|endors\w*|affiliat\w*|partner\w*|gifted|commission\w*)\b|\b(?:no|zero)\s+(?:sponsors?|sponsorships?|paid promotions?|brand deals?)\b|\bunsponsored\b|\bnon-?sponsored\b/i;
const MEDIA_CREDIT = /\b(?:music|songs?|gameplay|trailers?|scenes?|highlights?|replays?|tracks?|beats?|footage|photos?|photography|images?|pictures?|clips?|artwork|art|audio|sound(?:s| effects?)?|b-?roll|video clips?|videos?(?=\s+courtesy)|graphics?|fonts?|animations?|illustrations?|captions?|subtitles?|maps?|data|samples? from)\b[^.\n]{0,40}\b(?:provided|courtesy|supplied|licen[sc]ed|by)\b/i;
const MUSIC_LIBRARY = new Set("extrememusic epidemicsound artlist musicbed uppbeat soundstripe storyblocks envato audiojungle premiumbeat audiio lickd nocopyrightsounds ncs monstercat chillhop chillhopmusic thematic youtubeaudiolibrary incompetech bensound".split(" "));
const MUSIC = /\b(?:music|records|recordings|sounds?|beats|audio library|melodies)\b/i;
const SERVICE = /\b(?:services?|banking|bank|insurance|insured|credit|loans? (?:are|is)|data|odds|stats|statistics|coverage|support|financing|membership|therapy|quotes?)\b[^.\n]{0,60}\bprovided\b/i;
const DISCLOSED = /#(?:ad|ads|sponsored|advertisement|paidpartnership|paidad|sponsoredvideo)\b|\bpaid (?:partnership|promotion|collaboration|advertisement)\b|\b(?:this|today['’]?s) (?:video|episode|content|portion|segment)[^.\n]{0,20}\bsponsored\b/i;
/** Lines about sponsorship in general: how to become one, where to write, what the policy is. */
const NOT_A_DISCLOSURE = /\b(?:become|becoming|be) (?:a |our |my )?sponsor|\b(?:ethics|policy|inquir\w+|enquir\w+|business|contact|e-?mail|media kit|patreon|opportunit\w+|sponsorships)\b/i;
const OFFER = /\b(?:use|with|enter|apply|my|promo|discount|coupon|exclusive|referral)\s+(?:my\s+|the\s+|our\s+)?(?:exclusive\s+|promo\s+|discount\s+|coupon\s+)?codes?\b(?!\s+(?:examples?|samples?|snippets?|reviews?|editor|base|generation)\b)|\b\d{1,2}\s?%\s*(?:off|discount)|\$\d+\s*off|\bfree trial\b|\bdiscount\b|\bcoupon\b|\bscan\s+(?:the|my|this)\s+QR\s+code\b[^.!?\n]{0,60}\b(?:get|claim|save|start|try|free|off)\b|\b(?:mit|avec|con|com|met)\s+(?:dem\s+|meinem\s+|le\s+|mon\s+|el\s+|mi\s+|il\s+|mio\s+|o\s+|meu\s+|de\s+)?(?:code|c[óo]digo|codice)\b|\b\d{1,2}\s?%\s*(?:rabatt|de\s+r[ée]duction|de\s+descuento|di\s+sconto|korting)\b|\b(?:rabatt(?:code)?|gutschein(?:code)?|r[ée]duction|code promo|descuento|c[óo]digo|desconto|cupom|sconto|codice|korting(?:scode)?)\b|クーポン|割引|할인|\b(?:head|go)\s+(?:over\s+)?to\s+\S+\s+(?:to\s+(?:get|claim|save|start|try)|and\s+(?:claim|save)|for\s+(?:a|your|\d))\b/i;
/** The code itself: capitals or digits, or set apart by a colon or quotes. "Claude Code workflow" and "the QR code above" hold none. */
const CODE = /\b[Cc](?:odes?|ODES?)(?:\s*[:=]\s*["“'‘]?[A-Za-z0-9]{3,}|\s*["“'‘][A-Za-z0-9]{3,}|\s+(?!\d+\b)(?:(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{3,}|[A-Z0-9]{3,}\b))/;
const offers = (s: string) => OFFER.test(s) || CODE.test(s);
const AFFIL = /\baffiliate\b|\bcommissions?\b|\breferral\b|\brefer a friend\b/i;
const HEADING = /^[\W_]*(?:(?:(?:thanks|thank you)\s+to\s+)?(?:all\s+(?:of\s+)?)?(?:our|my|channel|video|this (?:video|episode)['’]?s|today['’]?s|podcast|show)\s+(?:[\w-]+\s+){0,2}?)?(?:partners?|sponsors?)(?:\s*(?:and|&|\/)\s*(?:partners?|sponsors?))?[\W_]*$/i;
/** "My website", "Camera:", "Second channel": the sponsor list is over. */
const OWN_LINE = /^[\W_]*(?:my\s+(?!sponsor|partner)|(?:second|main|other)\s+channel|website|web ?site|camera|lens(?:es)?|gear|equipment|mic(?:rophone)?|lights?|lighting|music|instagram|twitter|tik ?tok|facebook|discord|merch|store|shop|patreon|business|e-?mail|contact|follow|subscribe|socials?|credits?|chapters?|timestamps?|disclaimer)\b/i;
const CODE_HEADING = /^[\W_]*(?:my\s+|all\s+)?(?:discount|coupon|promo|promotional|exclusive)\s*(?:codes?|discounts?|deals?|links?|offers?)[\W_]*$/i;

const PHRASES: { re: RegExp; kind: Kind }[] = [
  { re: /\b(?:sponsored|brought to you|presented)\s+(?:in part\s+)?(?:by|with)[:\s]+/gi, kind: "paid" },
  { re: /\bpaid (?:partnership|promotion|collaboration|advertisement|ad|spot|placement|segment|integration)\s+(?:with|by|for|from)\s+/gi, kind: "paid" },
  { re: /\b(?:powered|supported|made\s+possible)\s+by\s+(?:our|my|the)\s+(?:good\s+|lovely\s+|amazing\s+)?(?:friends|team|folks|people)\s+(?:at|over\s+at|from)\s+/gi, kind: "partner" },
  { re: /\b(?:today['’]?s|this (?:video|episode|week|month)['’]?s|episode|video|channel|our|my)\s+sponsors?\s*(?:is|are|,|:|-|–|—)\s*/gi, kind: "paid" },
  { re: /(?:^|\n)[\W_]*sponsors?\s*[:–—-]\s*/gi, kind: "paid" },
  { re: /\b(?:gesponsert\s+von|sponsoris[ée]e?\s+par|patrocinad[oa]\s+por|sponsorizzato\s+da|gesponsord\s+door)\s+/gi, kind: "paid" },
  { re: /\b(?:wird|wurde|ist)\s+(?:euch\s+|dir\s+|ihnen\s+)?(?:pr[äa]sentiert|unterst[üu]tzt)\s+von\s+/gi, kind: "paid" },
  { re: /\b(?:made\s+possible|possible)\s+(?:in part\s+)?(?:by|thanks to|with(?:out)?(?:\s+the)?(?:\s+(?:help|support)\s+(?:of|from))?)\s+/gi, kind: "partner" },
  { re: /\b(?:partner(?:ed|ing)|in partnership|teamed up|teaming up|in collaboration|collaborat(?:ed|ing))\s+with\s+/gi, kind: "partner" },
  { re: /\b(?:sent|provided|gifted|supplied|loaned|donated)\s+(?:to (?:me|us)\s+)?(?:for free\s+)?(?:by|from)[:\s]+/gi, kind: "gifted" },
  { re: /\breceived\s+(?:this|these|a|an|the|my|free|our)\s+[^.\n]{0,40}?\bfrom\s+/gi, kind: "gifted" },
  { re: /\bcourtesy of\s+/gi, kind: "gifted" },
];
const THANKS = /\b(?:thanks?(?:\s+you)?|shout ?out)\b[,\s]*(?:so much\s+|again\s+|very much\s+)?(?:(?:to|for)\s+)?([^\n!?]{2,60}?)\s+(?:for|who)\s+(sponsor\w*|partner\w*|support\w*|making (?:this|today|the)|made this|sending|sent|providing|provided|gifting|hosting|supplying|loaning|hooking)/gi;
const SAID = /(?:^|[\n.!?]\s*|\s)([A-Z0-9][\w&.'’-]*(?:\s+[A-Z0-9&][\w&.'’-]*){0,3})\s+(?:has\s+|have\s+|had\s+|is\s+|are\s+|was\s+|kindly\s+|generously\s+|also\s+)*(sponsor(?:ed|ing|s)|sent|provided|supplied|gifted|loaned)\s+(me|us|over|this|these|the|today|a|an|my)\b/g;

/** "Ein großes Dankeschön an XbotGo, die uns die Kamera zur Verfügung gestellt haben", "gracias a Northwind por enviarme" */
const THANKS_ELSEWHERE = /\b(?:[Dd]ank(?:e|esch[öo]n)?(?:\s+(?:auch|nochmal))?\s+(?:geht\s+)?an|[Mm]erci\s+(?:à|a)|[Gg]racias\s+a|[Gg]razie\s+a|[Oo]brigad[oa]\s+(?:à|ao|a)|[Bb]edankt\s+aan|[Tt]ack\s+till)\s+@?([A-Z0-9][^\n!?,.]{1,40}?)[\s,]+(?:f[üu]r|die|der|das|pour|de|d['’]avoir|por|per|voor|f[öo]r|que|qui|che)\b([^.!?\n]{0,90})/g;
const PAID_ELSEWHERE = /\b(?:gesponsert|sponsoring|sponsoris|patrocin|sponsorizz|gesponsord|sponsra)/i, GIVEN_ELSEWHERE = /\b(?:verf[üu]gung\s+gestellt|bereitgestellt|geschickt|zugeschickt|gestellt|envoy|offert|pr[êe]t|enviar|enviado|mandar|mandado|regal|fornit|inviat|mandato|gestuurd|opgestuurd|skicka)/i;
/** A line in the chapter list that says where the advertisement is: "14:18 Ad", "1:05 Sponsor: Audible". */
const AD_CHAPTER = /^\W*\d{1,2}:\d{2}(?::\d{2})?\W*(?:ads?|adverts?|advertisement|sponsor(?:ed|ship)?(?:\s+(?:segment|message|spot|read|break|shout-?out))?|(?:a\s+)?(?:quick\s+)?word from (?:our|my|today['’]?s) sponsor|werbung|anzeige|publicit[ée]|publicidade?|reklam[ea]?|pubblicit[àa]|PR)\b\s*(?:[:–—|(-]\s*(.{2,40}))?\s*\)?\s*$/i;
/** "Sponsored Content: …", "[Ad] …": the title itself says so. */
const AD_TITLE = /^\W*(?:sponsored(?:\s+(?:content|video|post|by\b.*))?|ad|advert(?:isement)?|paid\s+(?:content|promotion|partnership)|anzeige|werbung|publicit[ée]|publicidad|reklam)\s*(?:[:|)\]–—]|\s-\s)/i;

interface Cand { name: string; kinds: Map<Kind, string>; linked: boolean; offer: boolean; top: boolean }

/** Everything commercial one video says, one row per brand. */
export function detectYouTubeV2(video: VideoInputV2, selfKeys: SelfKeys = {}): DetectionV2[] {
  const aliases = getAliases();
  // YouTube allows 5,000 characters. Anything longer (a transcript) is cut, and walls of blank space are closed up.
  const scrub = (s: string) => plainLetters(String(s || "")).slice(0, 12_000).replace(/[^\S\n]{3,}/g, "  ").replace(/(?:[^\S\n]*\n){4,}/g, "\n\n\n").replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, " ");
  const title = scrub(video.title), desc = scrub(video.description);
  // Take out denials clause by clause, so "not sponsored, but X sent me this" keeps the second half.
  const soften = (s: string) => s
    .replace(/\b(?:not|n['’]t|never)\s+(?:have\s+)?(?:be|been)\s+(?:made\s+)?possible\s+without\b/gi, " be possible thanks to ").replace(/\b(?:could|would)(?:n['’]t|\s+not)\s+(?:have\s+)?(?:\w+\s+){1,4}without\b/gi, " thanks to ").replace(/\bnot only\b/gi, " ")
    .replace(/\bif you(?:['’]re|\s+are|\s+have|['’]ve)?\s*(?:n['’]t|not|never|haven['’]t|aren['’]t|don['’]t)\s+(?:already\s+|yet\s+)?/gi, " if you ");
  const deny = (s: string) => soften(s).split(/(\n|(?<=[.!?])\s+|,?\s+(?=(?:but|however|though|although)\b))/i).map((c) => (NEGATED.test(c) ? " " : c)).join("");
  const text = deny(title + "\n" + desc);
  const lines = text.split("\n");
  const cands = new Map<string, Cand>();
  const vague = new Set<string>();                                                    // "sent from Tidewell", "received a question from Dana": a sender only if something else says so
  const add = (name: string, kind: Kind, evidence: string, extra: { linked?: boolean; offer?: boolean; top?: boolean } = {}) => {
    const k = norm(name); if (k.length < 2) return;
    if (isSelfRef(name.toLowerCase(), selfKeys) || (/\.[a-z]{2,6}$/i.test(name) && isSelfRef(name.toLowerCase().replace(/\.[a-z]{2,6}$/, ""), selfKeys)) || isNotABrand(name) || NEVER.has(k)) return;
    if ((kind === "link" || kind === "tag" || kind === "affiliate") && (JUNK.has(k) || PLATFORM.has(k))) return;
    const c = cands.get(k) || cands.set(k, { name, kinds: new Map(), linked: false, offer: false, top: false }).get(k)!;
    if (!c.kinds.has(kind)) c.kinds.set(kind, evidence.trim().replace(/\s+/g, " ").slice(0, 120));
    c.linked ||= !!extra.linked; c.offer ||= !!extra.offer; c.top ||= !!extra.top;
  };
  const mine = String(video.channelTitle || "").split(/[^A-Za-z0-9]+/).filter((w) => w.length >= 3 && !isWord(w)).map((w) => w.toLowerCase());
  const ownShop = (name: string, line: string) => !known(name) && (/\bmy (?:own |new |other )?(?:merch|store|shop|website|site|book|cookbook|course|brand|app|presets?|patreon)\b/i.test(line) || mine.some((w) => norm(name).startsWith(w)));
  /** "Take your data back with Incogni! Use code X": the brand sits in the sentence before, and the sentence points at it. */
  const pointedAt = (line: string): string => { for (const m of line.matchAll(/(?:^[^A-Za-z0-9]*|\b(?:[Ww]ith|[Uu]sing|[Tt]ry|to|by|at|from|[Dd]ownload|[Gg]et|[Jj]oin|[Mm]eet|via)\s+)([A-Z0-9][\w&.'’-]*(?:\s+[A-Z0-9][\w&.'’-]*){0,2})/g)) { const w = m[1].split(/\s+/); for (let n = w.length; n >= 1; n--) { const k = known(w.slice(0, n).join(" ").replace(/[.!?]+$/, "")); if (k && !(n === 1 && COMMON_WORD_BRANDS.has(w[0].toLowerCase())) && !JUNK.has(norm(k))) return k; } } return ""; };
  const lineAt = (i: number) => { const s = text.lastIndexOf("\n", i - 1) + 1, e = text.indexOf("\n", i); return text.slice(s, e < 0 ? undefined : e); };

  // 1. sentences that name a sponsor, a partner or a sender
  const quotes = [...text.matchAll(/(?:^|[\s(:])["“]([^"”\n]{12,220})["”](?=[\s.,!?)]|$)/gm)].filter((m) => m[1].trim().split(/\s+/).length >= 3).map((m) => [m.index!, m.index! + m[0].length] as [number, number]);
  /** Talk about a sponsor that is not this video's: quoted, past, or somebody else's. */
  const elsewhere = (s: number, e: number, m: string, kind: Kind): boolean => {
    if (quotes.some(([a, b]) => s > a && e < b)) return true;
    const from = Math.max(text.lastIndexOf("\n", s - 1), ...[". ", "! ", "? "].map((x) => text.lastIndexOf(x, s - 1))) + 1, pre = text.slice(Math.max(from, s - 80), s);
    if (/\b(?:old|former|ex|previous|past|dream|potential|future|first)[\s-]+(?:[\w-]+\s+)?sponsors?\b/i.test(m)) return true;
    if (/^sponsored/i.test(m) && (/\b(?:team|car|extension|league|club|stadium|driver|athlete|player|tournament|he|she|they|politician|study|bill)\s+(?:(?:was|were|is|are|got|being|been|has|have|had)\s+)*$/i.test(pre) || /^[^.!?\n]{0,60}\b(?:until|from|between|in)\s+(?:19|20)\d\d\b/.test(text.slice(e, e + 90)))) return true;
    if (/^presented/i.test(m) && /\b(?:event|conference|summit|festival|awards?|exhibition|tournament|race|concert|meetup|workshop|paper)\s+(?:(?:was|is|and|hosted)\s+)*$/i.test(pre)) return true;      // somebody else's event
    if (kind === "partner" && /^(?:partner(?:ed|ing)|teamed|teaming|collaborat)/i.test(m)) {
      const who = pre.match(/([A-Za-z0-9][\w&.'’-]*)\s+(?:has\s+|have\s+|had\s+|just\s+|recently\s+|officially\s+|is\s+|are\s+)*$/)?.[1];
      if (who && !/^(?:i|we|i['’]ve|we['’]ve|i['’]m|we['’]re|and|so|have|been|to|am|also|proudly|again|channel|video|team)$/i.test(who) && !isWord(who.replace(/['’]\w+$/, ""))) return true;
    }
    return false;
  };
  for (const p of PHRASES) for (const m of text.matchAll(p.re)) {
    const at = m.index! + m[0].length;
    if (elsewhere(m.index!, at, m[0].trim(), p.kind)) continue;
    if (p.kind === "gifted" && /^(?:provided|supplied|courtesy)/i.test(m[0]) && !/[A-Za-z]/.test(text.slice(text.lastIndexOf("\n", m.index! - 1) + 1, m.index!)) && !/^[^\n]{2,50}?\bfor\s+(?:the\s+purpose|free|(?:a\s+|this\s+)?(?:review|test(?:ing)?|video))\b/i.test(text.slice(at, at + 90))) continue;         // "Provided by Chillhop Music": the credit YouTube writes under a song
    if (p.kind === "gifted" && /^received/i.test(m[0]) && /\b(?:letter|award|e-?mail|notice|strike|message|call|offer|grant|scholarship|degree|diploma|invoice|bill|fine|refund|reply|response|threat|warning|complaint)\b/i.test(m[0])) continue;
    if (p.kind === "gifted" && MEDIA_CREDIT.test(lineAt(m.index!).slice(0, 200))) continue;
    if (/^provided/i.test(m[0]) && SERVICE.test(lineAt(m.index!))) continue;
    const loose = p.kind === "gifted" && (/^received/i.test(m[0]) || /\bfrom[:\s]+$/i.test(m[0]) && !/^(?:gifted|provided|supplied|loaned|donated)/i.test(m[0]));
    for (const n of readNames(text.slice(at, at + 90))) if (p.kind !== "gifted" || !(MUSIC.test(n) || MUSIC_LIBRARY.has(norm(n)))) { if (loose) vague.add(norm(n)); add(n, p.kind, m[0].trim() + " " + text.slice(at, at + 70).split("\n")[0]); }
  }
  for (const m of text.matchAll(/\b(?:today['’]?s|this (?:video|episode|week|month)['’]?s|our|my)\s+(?:[\w-]+\s+){0,3}?sponsor(s?)\s+(?=[A-Za-z0-9])/gi)) {        // "today's sponsor OBSBOT and", "our WAN clips sponsors Dell, dbrand and Razer"
    const at = m.index! + m[0].length, tail = text.slice(at, at + 90); if (!/^[A-Z0-9]/.test(tail) && !known(tail.split(/[\s,.!]/)[0])) continue;
    if (elsewhere(m.index!, at, m[0].trim(), "paid")) continue;
    for (const n of readNames(tail, m[1] ? 6 : 1, !!m[1])) add(n, "paid", m[0].trim() + " " + tail.split("\n")[0]);
  }
  for (const m of text.matchAll(/\b[Vv]on\s+([A-Z0-9][^\n!?]{1,40}?)\s+gesponsert\b|\b[Gg]racias a\s+([A-Z0-9][^\n!?]{1,40}?)\s+por patrocinar\b|\b[Mm]erci [àa]\s+([A-Z0-9][^\n!?]{1,40}?)\s+(?:de |d['’]avoir |pour )(?:avoir )?sponsoris|\b[Oo]brigad[oa] (?:a|ao|à)\s+([A-Z0-9][^\n!?]{1,40}?)\s+por patrocinar\b/g)) for (const n of readNames(m[1] || m[2] || m[3] || m[4], 1)) add(n, "paid", m[0]);
  for (const m of text.matchAll(/([A-Z0-9][\w&.'’-]*(?:\s+[A-Z0-9&][\w&.'’-]*){0,3})\s*,\s*(?:today['’]?s|this (?:video|episode|week|month)['’]?s|our|my)\s+(?:[\w-]+\s+){0,2}?sponsor\b/g)) if (!elsewhere(m.index!, m.index! + m[0].length, m[0], "paid")) for (const n of readNames(m[1], 1)) add(n, "paid", m[0]);        // "NordVPN, today's sponsor, ..."
  for (const m of text.matchAll(/([A-Z0-9][\w&.'’-]*(?:\s+[A-Z0-9&][\w&.'’-]*){0,3}),?\s+who(?:['’]s|\s+is|\s+are|\s+has|\s+have)\s+(?:kindly\s+|generously\s+|also\s+)?(?:been\s+)?sponsor(?:ing|ed)\b/g)) if (!elsewhere(m.index!, m.index! + m[0].length, "sponsoring", "paid")) for (const n of readNames(m[1], 1)) add(n, "paid", m[0]);      // "Brilliant, who are sponsoring this video"
  const unlinked = text.replace(/\s*[([]\s*https?:\/\/[^\s)\]]+\s*[)\]]/g, "");                                  // "Thank you to Railway (https://…) for sponsoring this video"
  for (const m of unlinked.matchAll(THANKS_ELSEWHERE)) { const paid = PAID_ELSEWHERE.test(m[2]); if (paid || GIVEN_ELSEWHERE.test(m[2])) for (const n of readNames(m[1], 1)) add(n, paid ? "paid" : "gifted", m[0]); }
  { const jp = japaneseSponsor(desc) || japaneseSponsor(title); if (jp) for (const n of readNames(jp.name, 1)) add(n, "paid", lineAt(Math.max(0, text.indexOf(jp.name)))); }
  for (const m of unlinked.matchAll(THANKS)) {
    const verb = m[2].toLowerCase(), kind: Kind = /^(?:sponsor|partner|mak|made)/.test(verb) ? "paid" : /^support/.test(verb) ? "partner" : "gifted";
    if (kind === "gifted" && MEDIA_CREDIT.test(m[0])) continue;
    for (const n of readNames(m[1])) add(n, kind, m[0]);
  }
  for (const m of text.matchAll(/(?:^|\n)[\W_]*sponsor(?:ed)?\s+(?=[A-Z0-9])/g)) { const at = m.index! + m[0].length; for (const n of readNames(text.slice(at, at + 60), 1)) if (known(n)) add(n, "paid", lineAt(at)); }        // "Sponsor Fifine Mixer & Mics"
  for (const m of text.matchAll(/\b[Tt]hanks?(?:\s+[Yy]ou)?[,\s]+(?:to\s+)?([A-Z][^\n!?]{1,40}?)\s+for\s+(?:the|this|these|our|my|letting|lending|giving|inviting|having|allowing|flying|early|access)\b/g)) for (const n of readNames(m[1], 1)) if (known(n) && !MEDIA_CREDIT.test(lineAt(m.index!))) add(n, "gifted", m[0]);   // "Thanks to Honda for the car": given, not stated as paid
  for (const m of text.matchAll(SAID)) {
    const kind: Kind = /^sponsor/i.test(m[2]) ? "paid" : "gifted";
    if (kind === "paid" && /^(?:the|a|an|over)$/.test(m[3]) && !/^\s+(?:\w+\s+)?(?:video|channel|episode|stream|podcast|trip|build|giveaway|project|series|segment|portion)\b/i.test(text.slice(m.index! + m[0].length))) continue;
    if (quotes.some(([a, b]) => m.index! > a && m.index! < b)) continue;
    if (kind === "gifted" && /^\s+(?:a|an|another|the)\s+(?:copyright|cease|strike|warning|invoice|bill|refund|fine|letter|e-?mail|text|dm|message|reminder|notice|survey|rejection|contract)\b/i.test(text.slice(m.index! + m[0].length))) continue;      // "Sony sent me a copyright strike"
    if (kind === "gifted" && !/^(?:me|us|over|this|these)$/.test(m[3]) && !(m[3] === "the" && /^[^.!?\n]{2,60}\b(?:for|to)\s+(?:a\s+|the\s+|this\s+)?(?:review|test(?:ing)?|try|video)\b/i.test(text.slice(m.index! + m[0].length)))) continue;
    for (const n of readNames(m[1], 1)) if (kind === "paid" || known(n)) add(n, kind, m[0]);
  }

  // 2. partner tags and known hashtags; "@brand" beside a disclosure
  for (const m of text.concat("\n", (video.tags || []).filter((t) => t.startsWith("#")).join(" ")).matchAll(/#([A-Za-z][A-Za-z0-9_]{2,34})/g)) {
    const t = m[1].toLowerCase(), pt = t.match(/^([a-z0-9]{3,}?)_?(partner|ambassador|sponsored|ad)$/);
    if (pt && (isSlogan(pt[1]) || (!aliases[pt[1]] && isActivity(pt[1], isWord)))) continue;
    if (pt && !aliases[t] && !/^(?:brand|paid|sponsored|the|my|our|hash|insta|influencer|creator|youtube|content|proud|official)$/.test(pt[1]) && !(pt[2] === "ad" && !aliases[pt[1]])) { add(brandFromLabel(pt[1]), pt[2] === "sponsored" || pt[2] === "ad" ? "paid" : "partner", "#" + m[1]); continue; }
    if (aliases[t] && !COMMON_WORD_BRANDS.has(t)) add(aliases[t], "tag", "#" + m[1] + " (hashtag)");
  }

  // 3. links, line by line, with what the line around them says
  let heading = 0, codes = 0, chapter = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (HEADING.test(line) && line.length <= 60) { heading = 10; continue; }
    if (CODE_HEADING.test(line)) { codes = 10; continue; }
    { const ad = line.length <= 90 ? line.match(AD_CHAPTER) : null; if (ad) { chapter = true; if (ad[1] && !/https?:|www\./i.test(ad[1])) for (const n of readNames(ad[1], 2)) if (known(n) || /^[A-Z0-9]/.test(ad[1])) add(n, "paid", line); } }
    { const word = line.length <= 90 ? line.match(/^\W*\d{1,2}:\d{2}(?::\d{2})?\W*(?:a\s+)?(?:quick\s+)?(?:word|message)\s+from\s+([A-Za-z0-9].{1,40}?)\s*$/i) : null; if (word) for (const n of readNames(word[1], 1)) if (known(n)) { chapter = true; add(n, "paid", line); } }      // "2:45 A word from Incogni"
    if (!line) { if (heading < 10) heading = 0; if (codes < 10) codes = 0; continue; }
    if (heading && OWN_LINE.test(line)) heading = 0;
    if (heading) heading--; if (codes) codes--;
    const near = [lines[i - 1] || "", lines[i - 2] || ""].join("\n");
    const offer = offers(line) || codes > 0, disclosed = DISCLOSED.test(line) || (/\bsponsor(?:s|ed|ing)?\b/i.test(line) && !NOT_A_DISCLOSURE.test(line));
    for (const m of disclosed || offers(line) ? line.matchAll(/(?<![\w./])@([a-z0-9][a-z0-9_.-]{2,29})/gi) : []) if (!/\b(?:follow|subscribe to|dm|instagram|ig|insta|twitter|tik ?tok|credits?|edit(?:ed|or)?(?: by)?|filmed by|feat|ft|channel)\W*$/i.test(line.slice(0, m.index!))) add(brandFromLabel(m[1].replace(/[._-]+$/, "")), disclosed ? "paid" : "affiliate", line, { offer });
    const links = readLinks(line).filter((l) => !l.platform);
    for (const l of links) {
      const before = line.slice(0, l.at).trim();
      const name = l.brand && !l.hidden ? spelled(l.brand, line) : nameBefore(before);
      if (!name || ownShop(name, line)) continue;
      const said = [...cands.values()].find((c) => norm(c.name).length >= 4 && norm(c.name) !== norm(name) && (norm(name).startsWith(norm(c.name)) || (norm(c.name).length >= 5 && norm(name).includes(norm(c.name))) || (norm(name).length >= 4 && norm(c.name).startsWith(norm(name)))) && norm(line).includes(norm(c.name)));
      if (said) { said.linked = true; said.offer ||= offer; continue; }
      const kind: Kind = disclosed && links.length === 1 ? "paid" : heading ? "partner" : offer || (l.affiliate && AFFIL.test(line)) ? "affiliate" : l.affiliate ? "affiliate" : "link";
      const next = lines[i + 1] || "", follows = links.length === 1 && offers(next) && !readLinks(next).length && !pointedAt(next) && !nameBefore(next.replace(/\bcodes?\s*[:=]?\s*["“'‘]?[A-Za-z0-9]{3,}["”'’]?/gi, " "));      // the code stands on the line under the link
      add(name, kind, line, { linked: true, offer: offer || follows || (i > 0 && links.length === 1 && offers(near) && !readLinks(near).length), top: i <= 4 });
    }
    // "PowerGPU (use code Danny at checkout)", or a link that hides its owner: the known brand on that line
    if (offer && !links.some((l) => l.brand && !l.hidden)) { const said = line.split(/(?<=[.!?])\s+/).find((x) => offers(x)) || line; const n = nameBefore(said.replace(/https?:\S*/g, " ").replace(/\bcodes?\s*[:=]?\s*["“'‘]?[A-Za-z0-9]{3,}["”'’]?/gi, " "), 40) || pointedAt(line); if (n) add(n, disclosed ? "paid" : "affiliate", line, { offer: true }); }
    // "iHerb discount code: ABC123", "ZORVEX Red Light Therapy - Code TEST for 15% off"
    if (!links.some((l) => l.brand && !l.hidden) && (CODE.test(line) || /\b(?:deals?|coupon)\b|\b(?:discount|promo|coupon|offer|referral|exclusive)\s+codes?\b/i.test(line))) {
      const head = line.replace(/^[^A-Za-z0-9]+/, "").match(/^([A-Za-z0-9][^:|–—\n]{1,48}?)\s*(?:[-–—:|(]\s*)?(?:(?:discount|promo|coupon|offer|referral|exclusive|use|my|with)\s+)*(?:codes?|deals?|coupon)\b(?:\s*[:=]|\s+["“'‘]?[A-Z0-9]{3,}|\s*["“'‘])/i)?.[1]?.trim();
      if (head) { const w = head.split(/\s+/); let n = ""; for (let i = Math.min(3, w.length); i >= 1 && !n; i--) n = known(w.slice(0, i).join(" ")) || ""; if (!n && /[A-Z]/.test(w[0]) && !isWord(w[0]) && w[0].length >= 3) n = w[0].replace(/['’]s?$/, ""); if (n && !isNotABrand(n) && !ownShop(n, line)) add(n, disclosed ? "paid" : "affiliate", line, { offer: true }); }
    }
    // "Use code ZACH10 at Lasfit": no link at all
    if (offer && !links.length) for (const m of line.matchAll(/\bcodes?\s*[:=]?\s*["“'‘]?[A-Za-z0-9]{3,}["”'’]?[^.\n]{0,30}?\b(?:at|on|with|from)\s+/gi)) for (const n of readNames(line.slice(m.index! + m[0].length), 1)) if (known(n) || !isWord(n)) add(n, "affiliate", line, { offer: true });
  }

  // 4. decide
  const all = [...cands.values()];
  const flagged = video.paidFlag === true, disclosedAnywhere = DISCLOSED.test(text) || chapter || AD_TITLE.test(title) || foreignAds(title + "\n" + desc).length > 0 || (video.tags || []).some((t) => /^#?(?:ad|sponsored)$/i.test(t));
  const explicit = all.filter((c) => c.kinds.has("paid"));
  let implied: Cand | null = null;
  if ((flagged || disclosedAnywhere) && !explicit.length) {
    // The video says it is paid but no sentence names who. Best supported brand wins; a tie goes to a person.
    const inTitle: string[] = []; { const w = title.split(/[^A-Za-z0-9&'’.+-]+/).filter(Boolean); for (let i = 0; i < w.length; i++) for (let n = Math.min(3, w.length - i); n >= 1; n--) { const s = w.slice(i, i + n).join(" ").replace(/['’]s$/, ""), k = known(s); if (k && /^[A-Z0-9]/.test(s) && !(n === 1 && COMMON_WORD_BRANDS.has(s.toLowerCase())) && !PLATFORM.has(norm(k)) && !JUNK.has(norm(k)) && !SHOPS.has(norm(k))) { inTitle.push(k); i += n - 1; break; } } }
    if (!all.some((c) => c.offer || c.kinds.has("partner") || c.kinds.has("gifted"))) for (const k of new Set(inTitle)) if (!cands.has(norm(k))) { add(k, "tag", title); const c = cands.get(norm(k)); if (c) all.push(c); }      // "Databricks Genie Tutorial": nothing in the description, but the title is about it
    const rank = (c: Cand) => (SHOPS.has(norm(c.name)) ? -40 : 0) + (c.kinds.has("partner") ? 60 : 0) + (c.offer ? 40 : 0) + (c.kinds.has("affiliate") ? 10 : 0) + (c.kinds.has("tag") ? 12 : 0) + (c.linked ? 10 : 0) + (c.top ? 25 : 0) + (known(c.name) ? 6 : 0) + (norm(title).includes(norm(c.name)) && norm(c.name).length >= 4 ? 30 : 0) + (c.kinds.has("gifted") ? 20 : 0);
    const r = all.map((c) => ({ c, s: rank(c) })).filter((x) => x.s >= 35).sort((a, b) => b.s - a.s);
    if (r.length && (r.length === 1 || r[0].s - r[1].s >= 15)) {
      const c = r[0].c; if ((c.offer || c.kinds.has("gifted")) && !c.kinds.has("partner")) implied = c;      // the offer or the gift is certain, that this company also paid is not: it keeps its own kind, and a person is asked
      else c.kinds.set("paid", [...c.kinds.values()][0]);
    }
  }
  const out: DetectionV2[] = [];
  for (const c of all) {
    const sources = [...c.kinds.keys()];
    const isPaid = c.kinds.has("paid"), said = isPaid && explicit.includes(c);
    const k: Kind = isPaid ? "paid" : c.kinds.has("partner") ? "partner" : c.kinds.has("gifted") ? "gifted" : c.kinds.has("affiliate") || c === implied ? "affiliate" : c.kinds.has("tag") ? "tag" : "link";
    const sure = !!known(c.name) || c.linked || c.kinds.size > 1;
    const maybePerson = c !== implied && ((k === "gifted" && !sure && (vague.has(norm(c.name)) || isPerson(c.name) || !/[A-Z]/.test(c.name))) || (k === "partner" && !known(c.name) && !c.linked && !c.offer && /\s/.test(c.name) && isPerson(c.name)));      // "in collaboration with Tom Tidewell": another creator
    const score = c === implied ? 4 : maybePerson ? 2 : k === "paid" ? (said ? (sure ? 9 : 7) : 5) + (flagged ? 1 : 0) : k === "partner" ? (sure ? 6 : 4) : k === "gifted" ? 4 : k === "affiliate" ? (c.offer ? 4 : 2) : 2;
    const relationship: Relationship = k === "paid" ? "confirmed_paid" : k === "partner" ? (/#\w*ambassador/i.test(c.kinds.get("partner") || "") ? "ambassador" : "disclosed_partnership") : k === "gifted" ? "gifted" : k === "affiliate" ? "affiliate" : "unverified";
    const signals = [flagged && isPaid ? "YouTube paid-promotion label" : "", k === "paid" ? (said ? "Explicit Sponsorship" : "Paid disclosure, brand from context") : k === "partner" ? "Partnership" : k === "gifted" ? "Product Seeding" : k === "affiliate" ? (c.offer ? "Discount Code" : "Affiliate link") : k === "tag" ? "Hashtag only" : "Link only", c === implied ? MARKED_PAID : ""].filter(Boolean).join(", ");
    out.push({
      brand: c.name, confidenceScore: score, confidenceLabel: score >= 5 ? "High" : score >= 3 ? "Medium" : "Low",
      signals, evidence: c.kinds.get(k) || [...c.kinds.values()][0], isMassSponsor: isMassSponsor(c.name.toLowerCase()),
      relationship, review: c === implied || (isPaid && !said && !c.kinds.has("partner")) || (k === "paid" && !sure && (c.name.split(" ").length > 2 || !/[A-Z]/.test(c.name))) || (k === "gifted" && !sure) || maybePerson, sources,      // that money changed hands is certain, who paid is our reading of the rest
    });
  }
  // YouTube itself, the title or the chapter list says money changed hands and nothing says whose: record that, do not guess.
  if ((flagged || chapter || AD_TITLE.test(title)) && !implied && !out.some((d) => d.relationship === "confirmed_paid")) out.push({ brand: UNKNOWN_BRAND, confidenceScore: 8, confidenceLabel: "High", signals: flagged ? "YouTube paid-promotion label, brand unclear" : "Paid disclosure, brand unclear", evidence: flagged ? "YouTube marks this video as including paid promotion" : chapter ? (lines.find((l) => AD_CHAPTER.test(l.trim())) || title).trim() : title.trim().slice(0, 120), isMassSponsor: false, relationship: "confirmed_paid", review: true, sources: [flagged ? "flag" : "text"] });
  return out.sort((a, b) => b.confidenceScore - a.confidenceScore);
}

/** The way the line itself spells the brand the link points to: "Mint Mobile: https://mint-mobile.58dp.net" */
function spelled(brand: string, line: string): string {
  if (known(brand)) return known(brand)!;
  const k = norm(brand); if (k.length < 4) return brand;
  const bare = k.replace(/^(?:get|try|join|use|shop|drink|eat|wear|buy|hello|weare|go|the)(?=[a-z0-9]{4,})/, "").replace(/(?:store|shop|official|usa)$/, "");
  const w = line.replace(/https?:\S+/g, " ").split(/[^A-Za-z0-9&'’.+-]+/).filter(Boolean);
  for (let i = 0; i < w.length; i++) for (let n = 1; n <= 3 && i + n <= w.length; n++) { const s = w.slice(i, i + n).join(" ").replace(/[.'-]+$/, ""); if (norm(s) === k && /[A-Z]/.test(s)) return s; if (bare !== k && bare.length >= 4 && norm(s) === bare) return known(s) || (/[A-Z]/.test(s) ? s : normalizeBrandName(s)); }
  return brand;
}

/** A hidden link ("ELEGOO: https://awin1…"): only a brand we already know, named right before it, counts. */
function nameBefore(before: string, words = 9): string {
  const w = before.replace(/[:\-–—>→(]+\s*$/, "").split(/\s+/).filter(Boolean).slice(-words);
  for (let i = 0; i < w.length; i++) for (let n = Math.min(3, w.length - i); n >= 1; n--) {
    const s = w.slice(i, i + n).join(" ").replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ""), k = known(s) || known(s.replace(/['’]s$/, ""));
    if (w[i + n] && PLACES.has(norm(s + w[i + n]))) { i += n; break; }                               // "United States: https://…" is a country
    if (k && norm(s).length >= 3 && /^[A-Z0-9]/.test(s) && !isNotABrand(s) && !(n === 1 && COMMON_WORD_BRANDS.has(s.toLowerCase())) && !JUNK.has(norm(k))) return k;
  }
  return "";
}
