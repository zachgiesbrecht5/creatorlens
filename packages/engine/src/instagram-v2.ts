// Instagram detection, second engine. Runs only when the worker is told to (IG_DETECTOR=v2).
//
// Why a second engine: Instagram's API returns captions with the "@" stripped from every mention
// ("with @pergolux_us" arrives as "with pergolux_us"), so the first engine's @handle rules never fire
// in production. This one reads the caption as words, works out which ones are stripped handles, and
// asks two separate questions: is this post commercial, and if so who is the brand?
//
// Pure: caption in, findings out. No network, no storage.

import { getAliases } from "./registry";
import { MASS_SPONSOR_BRANDS } from "./aliases";
import { COMMON_WORD_BRANDS, HOUSEHOLD, INSTITUTION, isCompound, isNotABrand, isPerson, isWord, nameKey, RARELY_A_WORD, WORD_BRANDS } from "./brand-names";
import { foreignAds, isActivity, isSlogan, japaneseSponsor, plainLetters } from "./disclosure";
import { PLACES } from "./places";
import type { IgFinding } from "./instagram";
import type { Relationship } from "./relationship";

export interface IgFindingV2 extends IgFinding {
  relationship: Relationship;
  /** A person should look: the post is commercial but the brand, or the nature of the deal, is not certain. */
  review: boolean;
  /** The brand's Instagram handle when the caption (or the label) gives it. */
  handle: string | null;
  /** Where the brand came from, strongest first. */
  sources: string[];
}

export interface DetectContext {
  /** Handles that belong to creators we track: never sponsors unless a partner tag says so. */
  isCreator?: (handle: string) => boolean;
  /** Known Instagram handle or brand key -> brand name, from the database. */
  brandByHandle?: (handle: string) => string | undefined;
  /** The creator's display name: their own shop or practice is not a sponsor. */
  ownName?: string;
  /** Partners named in the platform's paid-partnership label, when that source was read for this post. */
  labelPartners?: string[];
}

const norm = nameKey;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const TAIL = /(?:[._-]?(?:official|officiel|oficial|global|usa|canada|hq))+$|[._-](?:us|uk|ca|eu|au|de|fr|inc|shop|store|co|app|brand|na)$/i;
/** jblaudio, samsungmobile, targetstyle: a department of a company we know. */
const PRODUCT_LINE = /(?:originals|stores?|electronics|mobile|audio|gaming|tech|home|beauty|skincare|cosmetics|coffee|kitchen|appliances|studios?|creators?|social|northamerica|america|app|life|style|fit|sports?|outdoors?|foods?|snacks?|drinks?|energy|supps|supplements|nutrition|toys|auto|motors?|travel|hotels?|airlines|photo|pro|world|club|kids|baby|pets?|mens?|womens?|m[ae]n|wom[ae]n|brasil|brazil|mexico|espana|deutschland|germany|france|italia|italy|nederland|polska|sverige|norge|danmark|australia|india|japan|korea|philippines|indonesia|malaysia|singapore|thailand|vietnam|uae|africa|europe|latam)$/;
/** pergolux_us, lafeeca.official, officialfritos, ikeausa -> pergolux, lafeeca, fritos, ikea */
export function handleStem(h: string): string {
  let s = String(h || "").toLowerCase().replace(/^[@#]/, "").replace(/[._]+$/, "");
  for (let i = 0; i < 3; i++) { const n = s.replace(TAIL, ""); if (n === s || norm(n).length < 3) break; s = n; }
  if (/^(?:official|the\.?real)[a-z]/.test(s) && norm(s).length >= 11) s = s.replace(/^official[._]?/, "");
  if (/^[a-z]{4,}us$/.test(s) && getAliases()[s.slice(0, -2)]) s = s.slice(0, -2);
  s = norm(s);
  const line = s.match(PRODUCT_LINE)?.[0]; if (line && s.length - line.length >= 3 && !(getAliases()[s] || HOUSEHOLD[s])) { const root = s.slice(0, -line.length); if (getAliases()[root] || HOUSEHOLD[root]) s = root; }
  return s;
}

// ── tokens ─────────────────────────────────────────────────────
interface Tok { t: string; low: string; s: number; e: number; hash: boolean; at: boolean; line: number; i: number; start: boolean; skip: boolean; trail: boolean; page: boolean }

const PROSE = /^(?:the|a|an|my|our|your|is|are|was|with|for|and|to|in|on|of|it|its|you|we|this|that|so|just|have|has|when|how|what|because|but|if|from|these|those|about|will|can|like|get|got|been|be)$/;
const ROLE = "(?:1st|2nd|3rd|first|second)?\\s*(?:a\\.?c\\.?|a\\.?d\\.?|d\\.?p\\.?|d\\.?o\\.?p\\.?|p\\.?d\\.?|p\\.?a\\.?|director(?: of photography)?|dir|directed by|exec(?:utive)? producer|producer|produced by|gaffer|(?:key )?grip|best boy|production design(?:er)?|art director|set design(?:er)?|prop(?:s| stylist)?|mua|h?mua?h?|hmu|make-?up|hair(?: ?stylist)?|grooming|stylist|styling|styled by|wardrobe|models?|talent|photographer|photography|photos?|shot by|video(?:grapher|graphy)?|editor|edited by|edit|vfx|colou?r(?:ist| grade)?|sound|audio|music|composer|casting|bts|retouch(?:er|ing)?|lighting|steadi ?cam|choreograph(?:er|y|ers)|writer|written by|vr dp|camera(?: op(?:erator)?)?|gown|dress|jewel(?:le)?ry|florals?|venue|planner)";
const ROLE_PAIR = new RegExp(`(?:^|[\\s|•·,/])(${ROLE})\\s*[:|]\\s*`, "gi");

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  const re = /[@#]?[A-Za-z0-9À-ÿ][A-Za-z0-9À-ÿ._&'’\-+]*/g;
  let m: RegExpExecArray | null; let line = 0, at = 0, i = 0;
  while ((m = re.exec(text)) !== null) {
    if (/[@#]/.test(m[0][0]) && /[A-Za-z0-9]/.test(text[m.index - 1] || "")) continue;
    while (at < m.index) { if (text[at] === "\n") line++; at++; }
    const t = m[0].replace(/[.'’\-+&]+$/, "") || m[0];
    const before = text.slice(Math.max(0, m.index - 3), m.index), last = out[out.length - 1], page = !!last && last.line === line && text.slice(last.e, m.index) === "/" && (last.page || DOMAIN_END.test(last.low));      // "mubi.com/dana": the second half is a page
    out.push({ t, low: t.toLowerCase(), s: m.index, e: m.index + t.length, hash: t[0] === "#", at: t[0] === "@", line, i: i++, start: m.index === 0 || /[.!?\n:…]\s*$|^\s*$|\n/.test(before), skip: page, trail: false, page });
  }
  // Film and shoot credits: "1st AC: jo_tidewater AD: samlighting". Two or more role pairs make a credit block; everyone in it is crew.
  const pairs = [...text.matchAll(ROLE_PAIR)];
  if (pairs.length >= 2) {
    const from = pairs[0].index!, last = pairs[pairs.length - 1]; const nl = text.indexOf("\n", last.index! + last[0].length); const to = nl === -1 ? text.length : nl;
    for (const k of out) if (k.s >= from && k.s < to && !k.hash) k.skip = true;
  } else for (const p of pairs) if (!/^a\.?d\.?$/i.test(p[1].trim())) { const from = p.index!, nl = text.indexOf("\n", from + p[0].length); for (const k of out) if (k.s >= from && k.s < (nl === -1 ? Math.min(text.length, from + p[0].length + 40) : nl) && !k.hash) k.skip = true; }
  // "📸 northwind.photo": whoever follows a camera emoji took the picture.
  for (const m of text.matchAll(/(?:📸|📷|🎥|📽️?|🎬)\s*(?:[:|\-]|by|x)?\s*@?(?=[A-Za-z0-9])/gu)) { const k = out.find((x) => x.s >= m.index! + m[0].length - 1); if (k && k.s <= m.index! + m[0].length + 1 && !k.hash && /^[a-z0-9._]+$/.test(k.t)) k.skip = true; }
  // the code itself is not a brand: "use code “Harbor50”"
  for (const m of text.matchAll(/\bcodes?[:\s]+["“'‘]?/gi)) { const k = out.find((x) => x.s >= m.index! + m[0].length - 1); if (k && k.s <= m.index! + m[0].length + 1 && /\d|[A-Z].*[A-Z]/.test(k.t) && !k.hash) k.skip = true; }
  // Keyword soup: "gaming ~ desk ~ cozy ~ room ~ Nintendo ~ switch". Words in it are search terms.
  for (const l of text.matchAll(/[^\n]+/g)) {
    const seg = l[0].split(/[~•|·]/); if (seg.length < 6) continue;
    const short = seg.filter((x) => x.trim().split(/\s+/).length <= 3).length; if (short / seg.length < 0.7) continue;
    const firstSep = l[0].search(/[~•|·]/); const head = l[0].slice(0, firstSep); const cut = head.split(/\s+/).length > 6 ? firstSep - (head.length - head.replace(/\S+\s*$/, "").length) : 0;
    for (const k of out) if (k.s >= l.index! + cut && k.s < l.index! + l[0].length && !k.hash) k.skip = true;
  }
  // Trailing handles: bare words after the hashtag block ("#family cricut stickitwithcricut") are stripped mentions.
  const lastHash = [...out].reverse().find((k) => k.hash);
  if (lastHash) { const tail = out.filter((k) => k.i > lastHash.i); if (tail.length <= 8 && !tail.some((k) => PROSE.test(k.low))) for (const k of tail) k.trail = true; }
  const lastBare = out.filter((k) => !k.hash);
  for (const k of lastBare) {                                                                            // "can't wait for you to see it! northwind #ad"
    const n = out[k.i + 1], p = out[k.i - 1], ends = !n || n.hash || /\n/.test(text.slice(k.e, n.s)), begins = !p || p.hash || /[\n.!?…]\s*$|\p{Extended_Pictographic}\uFE0F?\s*$/u.test(text.slice(p.e, k.s));
    if (ends && begins && (n?.hash || p?.hash)) k.trail = true;
  }
  return out;
}

/** 0 = ordinary word, 1 = not in the dictionary, 2 = shaped like a handle, 3 = certainly a handle. */
function handleness(k: Tok): number {
  const t = k.t.replace(/^[@]/, "");
  if (k.at) return 3;
  if (k.hash || /^\d/.test(t) && !/[a-z]{3}/i.test(t)) return 0;
  if (/^(?:e\.g|i\.e|p\.m|a\.m|vs|etc|u\.s|u\.k|d\.c|n\.y|l\.a|st|mr|mrs|ms|dr)\.?$/i.test(t)) return 0;
  if (/[a-z0-9]_[a-z0-9_]*/i.test(t)) return 3;
  if (/^[a-z0-9]+(?:\.[a-z0-9]+)+$/i.test(t) && !/^\d+(?:\.\d+)+$/.test(t)) return DOMAIN_END.test(t) ? 0 : /[a-z]{3}/i.test(t) && !/^\d+\.\d/.test(t) && !t.split(".").every((w) => isWord(w) && !/\d/.test(w) && !PLACES.has(w.toLowerCase())) ? 3 : 0;   // "fellow.hongkong" is a handle, "coffee.this" a missing space
  if (/^[a-z]{3,}[A-Z][A-Za-z]{2,}$/.test(t) && t.length >= 9) return 2;                              // "drinkGoodPeels": typed the way its owner writes it
  if (/^[a-z]+$/.test(t) && t.length >= 9 && /^(?:official|the)[a-z]+|[a-z]+(?:official|usa|beauty|cosmetics|skincare)$/.test(t) && !isWord(t)) return 2;
  if (/^[a-z]{3,}\d+[a-z0-9]*$|^\d+[a-z]{4,}$/.test(t) && !/^\d+(?:st|nd|rd|th|am|pm|min|mins|hrs?|days?|weeks?|months?|years?|yo|oz|ml|lbs?|kg|pack|piece|step)$/.test(t)) return 2;
  if (/^[a-z]{5,}$/.test(t) && !isWord(t) && !/(?:istic|esque|ification|mente|ción|ment|ness|iest|ingly|ously)$/.test(t)) return 1;
  return 0;
}
const NETWORK_HANDLE = /^(?:howl(?:dot)?link|howl|ltk|shop\.?ltk|liketoknow\.?it|shopmy(?:shelf)?|mavely(?:influencer)?|linktree|beacons(?:\.ai)?|stan\.?store|stanforcreators|geniuslink|magiclinks|collabstr|aspireiq|grin\.co)$/;
const DOMAIN_END = /\.(?:com|co|io|ai|app|shop|store|org|net|ca|us|uk|eu|it|ly|to|health|tv|gg|dev|me|info|biz|life|world|club)$/i;
const SKIP_DOMAIN = new Set("instagram youtube youtu tiktok facebook twitter x linktr linktree liketk beacons stan bit bitly tinyurl amzn a amazon ltk shopltk liketoknow rstyle shopmy geni howl mavely shrsl snipfeed substack patreon gmail hotmail yahoo outlook icloud spotify apple google link linkin tap bio t".split(" "));

/** "30 Google searches deep", "Amazon finds", "my Instagram reel": the name of a place on the internet, not a company in a deal. */
const EVERYDAY_USE: Record<string, RegExp> = {
  google: /^\s+(?:search(?:es|ed|ing)?|translate|it\b|that\b|results?|reviews?|rabbit|says?|said|maps?\s+(?:link|says))/i,
  amazon: /^\s+(?:finds?|favou?rites?|cart|order|package|boxes|haul|storefront|link|list|must|delivery|wish ?list|purchases?)/i,
  netflix: /^\s+(?:and\s+chill|shows?|series|binge|movies?|documentary|marathon|special)/i, spotify: /^\s+(?:playlist|wrapped)/i, uber: /^\s+(?:rides?|home|drivers?)/i, zoom: /^\s+(?:calls?|meetings?|fatigue)/i,
  ...Object.fromEntries(["youtube", "instagram", "tiktok", "facebook", "pinterest", "reddit", "snapchat", "twitter"].map((n) => [n, /^\s+(?:videos?|channels?|reels?|stor(?:y|ies)|posts?|feed|trends?|trending|made me|comments?|tutorials?|algorithm|live|dms?|page|bio|famous|creators?|influencers?|dance|hacks?|shop|account|followers?)/i])),
};
// Places a post tells you to buy, rather than who paid for it. A partner tag ("#WalmartPartner") overrides this.
const RETAILERS = new Set("walmart target amazon sephora ulta ultabeauty bestbuy costco kroger cvs walgreens nordstrom macys kohls homedepot thehomedepot lowes lowe s wayfair whole foods wholefoods traderjoes shoppers shoppersdrugmart canadiantire loblaws sobeys metro samsclub albertsons safeway publix meijer hyvee boots tesco superdrug asos revolve zappos etsy ebay gamestop staples ikea steam appstore googleplay youtube instagram tiktok facebook".split(" "));

// ── commercial evidence ────────────────────────────────────────
type Kind = "paid" | "partner" | "affiliate" | "gifted" | "hosted" | "production" | "ambassador";
interface Ev { kind: Kind; s: number; e: number; text: string; bare?: boolean }

const P = (re: RegExp, kind: Kind, bare = false) => ({ re, kind, bare });
const EVIDENCE = [
  P(/#(?:ad|ads|advert|advertisement|advertising|sponsored|spon|sponsoredpost|sponsoredcontent|sponsoredby|paidpartnership|paidpartner|paidad|paidcollab|spons[eo]r+[eo]?d|werbung|anzeige|publicidad)(?![a-z0-9_])/gi, "paid"),
  P(/\bpaid\s+(?:partnership|partner|promotion|collab(?:oration)?|ad|post|content|media|endorsement)\b/gi, "paid"),
  P(/\bspons[eo]r+ed\s+(?:by|post|content|video|reel|ad)\b|\bsponsored\s*(?:$|\n|[|•·:)\]])/gim, "paid"),
  P(/[[(]\s*(?:ad|ads|sponsored|paid)\s*[\])]/gi, "paid", true),
  // "thank you zorvex for sponsoring this reel", "zorvex sponsored this video", "Sponsor: zorvex", "zorvex paid me to show you"
  P(/\bfor\s+(?:kindly\s+|generously\s+)?sponsoring\s+(?:(?:this|today|my|our|the)\b(?!\s+(?:[\w'’-]+\s+)?(?:teams?|clubs?|events?|leagues?|season|school|class|kids?|tournament|players?|jerseys?|games?|match|charity|fundraiser|visa)\b)|(?:me|us)\b)|\bfor\s+sponsoring\s*(?=[.!,#\n]|$|\p{Extended_Pictographic})/giu, "paid"),
  P(/(?<!\b(?:i|we|they|he|she|who|that|nobody|not|never|is|was)\s+)\bsponsored\s+(?:this|today['’]s|my|our)\s+(?:video|reel|post|content|series|episode|vlog|giveaway|trip|stay|recipe|project|look)\b/gi, "paid"),
  P(/(?:^|\n)[^\w\n]*(?:today['’]s\s+|video\s+|post\s+)?sponsor\s*[:：]\s*(?=@?[A-Za-z0-9])|\b(?:today['’]s|this\s+(?:video|reel|post|week|episode)['’]s)\s+sponsor\b/gi, "paid"),
  P(/\b(?:paid|paying)\s+(?:me|us)\s+to\s+(?:show|share|tell|talk|say|make|post|try|test|create|promote|film|wear|review|feature)\b/gi, "paid"),
  P(/(?:^|\n)\s*ad\b(?!\s*(?:hoc|lib|nauseam|infinitum|astra|hominem|blocker)|-?free|\s+(?:campaign|agency|agencies|spend|revenue))/gi, "paid", true),
  P(/\bAD\b(?!\s*(?:HOC|LIB|ASTRA)|\s*[:|]\s*[a-z0-9._]+\s+(?:gaffer|dp|mua))/g, "paid", true),
  P(/(?<!\b(?:an|the|this|that|my|new|his|her|your|our|a|first|old|video|tv|bowl|every|no)\s)\bad\s*(?=$|\n)/gim, "paid", true),
  P(/\bad\s*[|•·]\s?|\bad\s*[-–—]\s/gi, "paid", true),
  P(/\bthis is an? (?:paid )?ad\b/gi, "paid", true),
  P(/\bin\s+(?:proud\s+|official\s+)?partnership\s+with\b|\bpartner(?:ed|ing|s|ship)?\s+(?:up\s+)?with\b|\bin\s+collab(?:oration)?\s+with\b|\bcollab(?:orat(?:ed|ing|e|ion))?\s+(?:with|x)\b|\bteam(?:ed|ing)?\s+up\s+with\b|\bbrought to you by\b|\bmade possible by\b|\bpresented by\b/gi, "partner"),
  P(/\b(?:my|our)\s+(?:very\s+)?(?:new|own|first|second|third|fourth|latest|exclusive|limited|capsule|textile)\s+(?:[\w'’-]+\s+){0,3}?(?:collection|capsule|line)\s+with\b/gi, "partner"),      // "our third bedding collection with zorvexlinen"
  P(/\b(?:brand\s+)?ambassador\b(?!s?\s+(?:program|bridge|to\s+the))/gi, "ambassador"),
  P(/\b(?:i['’]?m|i am|we['’]?re|we are|being|became|become|as)\s+(?:now\s+|officially\s+)?the\s+(?:new\s+|official\s+)*face\s+of\b/gi, "ambassador"),
  P(/\bcommission(?:ed|ing)\s+(?:this|by|me|us|for|piece|work|a|the)\b|\bbrought me on\b|\bhired (?:me|us) (?:to|for)\b|\b(?:shot|directed|filmed|photographed|created|made|produced)\s+(?:this\s+)?(?:campaign\s+)?for\s+(?=@?[a-z0-9]+[._][a-z0-9])|\bclient:\s/gi, "production"),
  P(/\b(?:use|using|with|enter|apply|or|my|exclusive|extra|search|redeem|type|claim)\s+(?:my\s+|the\s+|our\s+|exclusive\s+)?(?:discount\s+|promo\s+|coupon\s+|creator\s+)?code\b(?!\s+(?:red|blue|of|review|editor|base|that|is|in|was|and|(?:on|from)\s+(?:the|your|its|each))\b)|\b(?:promo|discount|coupon|exclusive|creator|referral)\s+codes?\b/gi, "affiliate"),
  P(/\b(?:\d{1,3}\s?(?:%|percent)\s+off|[$£€]\s?\d+\s+off|\d{1,2}\s+(?:days?|weeks?|months?)\s+(?:for\s+)?free|free\s+(?:trial|month|week))\b[^.!?\n]{0,60}?\s(?:at|with|via|through|on|using)\s+(?:https?:\/\/)?(?:www\.)?(?=(?:[a-z0-9-]+\.)+(?:com|co|io|app|ai|tv|shop|store|org|net|club|health)\/[\w@-]{3,})/gi, "affiliate"),      // "60 days free at mubi.com/dana"
  P(/\b(?:[Cc]ode|CODE)[:\s]+["“'‘]?(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*[A-Z0-9][A-Za-z0-9]*[A-Z0-9])[A-Za-z0-9]{4,20}\b/g, "affiliate"),
  P(/\baffiliate\s+(?:link|links|partner|code)\b|#affiliate(?:link|links|partner)?\b|\bearn\s+(?:a\s+)?(?:small\s+)?commissions?\b|\bcommissionable\b|\b(?:my|this|the)\s+(?:discount|affiliate|referral)\s+link\b/gi, "affiliate"),
  P(/\bgifted\b|#gifted\w*|#gift(?:edby)\w*|\bpr\s+(?:package|box|haul|gift|sample)\b|#pr(?:package|gift|sample)?(?![a-z0-9_])|\bfor sending\b|\bsent\s+(?:me|us)\s+(?:this|these|the|a|some|over)\b|\bcomplimentary\b|#complimentary\b/gi, "gifted"),
  P(/\b(?:flights?|hotels?|stay|trip|travel|accommodations?|expenses|visit|weekend)\b[^.!?\n]{0,30}\b(?:covered|comped|paid\s+for)\s+by\b/gi, "hosted"),
  P(/\binvited by\b|[([]\s*hosted\s*[)\]]|#hosted(?:stay|trip|by\w*)?(?![a-z0-9_])|\bhosted (?:stay|trip|visit)\b/gi, "hosted"),
  // German, French, Spanish, Portuguese, Italian, Dutch
  P(/\bbezahlte\s+(?:partnerschaft|werbung|kooperation)|(?:^|\n)\s*(?:werbung|anzeige)\s*(?=$|\n|[|:•–-])|\bgesponsert\s+von\b|\bwird\s+[^.\n]{0,30}gesponsert\b/gim, "paid"),
  P(/#(?:adv|publi|publicit[eé]|reklame|reclame|advertentie|kooperation)(?![a-z0-9_])|(?:^|\n)\s*(?:publicidad|publi|pubblicit[àa]|publicit[ée]|advertentie|reclame|reklame)(?=\s*[.:|]|\s+@?[a-z])/gim, "paid"),
  P(/\bcollaboration\s+commerciale|\bpartenariat\s+r[ée]mun[ée]r[ée]|\bsponsoris[ée]e?\s+par\b|\bcolaboraci[óo]n\s+pagada|\bpatrocinad[oa]\s+por\b|\bparceria\s+paga|\bsponsorizzato\s+da\b|\bbetaalde\s+samenwerking|\bgesponsord\s+door\b/gi, "paid"),
  P(/wsp[óo][łl]prac[aęąy]\s+reklamow\w*(?=\s+z\s)|kaupallinen\s+yhteisty[öo]/gi, "paid"),
  P(/\bin\s+(?:kooperation|zusammenarbeit)\s+mit\b|\ben\s+(?:partenariat|collaboration)\s+avec\b|\ben\s+colaboraci[óo]n\s+con\b|\bem\s+parceria\s+com\b|\bin\s+collaborazione\s+con\b|\bin\s+samenwerking\s+met\b|\bi\s+samarbe(?:te|id|jde)\s+med\b|\bwe\s+wsp[óo][łl]pracy\s+z\b/gi, "partner"),
  P(/\bhosted by\b|\b(?:thanks|thank you)\b[^.!?\n]{0,60}\bfor\s+(?:having|hosting|inviting)\b|\bpress trip\b|\binvited (?:me|us) (?:to|out|for)\b/gi, "hosted"),
];
/** "a mini doc for visitmaine", "campaign for northwind.co": work made for whoever comes next. Counts only when that is a handle or a brand we know. */
const MADE_FOR = /\b(?:stills|mini[\s-]?doc|doc(?:umentary|u-?series)?|short film|brand film|campaign|commercial|lookbook|promo video|ad spot)\s+(?:i\s+(?:shot|made|directed|filmed)\s+)?for\s+(?:the\s+(?:team|folks|people)\s+at\s+)?/gi;
const NAME_LIST = /^[A-ZÀ-Þ][a-zà-ÿ]+(?:,\s+(?:(?:and|&)\s+)?[A-ZÀ-Þ][a-zà-ÿ]+)+|^[A-ZÀ-Þ][a-zà-ÿ]+\s+(?:and|&)\s+[A-ZÀ-Þ][a-zà-ÿ]+\b/;
/** Whatever comes next is what the brand is better than. */
const RIVAL = /\b(?:instead of|rather than|better than|cheaper than|unlike|(?:switch|mov)(?:ed|ing) from|(?:have|['’]ve) tried|used to use|compared (?:to|with)|alternatives? to|dupes? (?:for|of)|ditch(?:ed|ing)?|replac(?:ed|es|ing))\b[^.!?\n]{0,60}$/i;
const NEGATED = /\b(?:not|isn['’]?t|aren['’]?t|wasn['’]?t|never|no|non|zero)[\s-]+(?:(?:an?|even|being|currently|actually|in any way)\s+)?(?:paid\s+|sponsored\s+)?(?:ad|ads|sponsored|sponsorship|spon|paid|affiliated|endorsed|gifted|partnered)\b|#(?:not|non|un)(?:an?)?(?:ad|sponsored|spon|sponsoredpost|paid|gifted)\b|\bunsponsored\b|\b(?:wish|if only|manifesting)\b[^.!?\n]{0,30}\bsponsored\b/gi;

/** The words of a disclosure without a disclosure: quoted, refused, past, about someone else, or about ads in general. */
function notOurs(text: string, s: number, e: number, kind: Kind, m: string, quotes: [number, number][]): boolean {
  if (quotes.some(([a, b]) => s > a && e < b)) return true;                                       // the podcast ad said "this episode is sponsored by ..."
  const from = Math.max(text.lastIndexOf("\n", s - 1), ...[". ", "! ", "? ", ".\n"].map((x) => text.lastIndexOf(x, s - 1))) + 1, pre = text.slice(Math.max(from, s - 90), s), post = text.slice(e, e + 60);
  if (/^\s?\?/.test(post) || /^\s*[:\-–]\s*(?:none|no|nope|zero|n\/a)\b/i.test(post)) return true;    // "Ad? No.", "Paid promotion: none"
  const tag = m[0] === "#", phrase = !tag && m.length > 3;
  if (kind === "paid" && /^\s+for\s+(?:neither|none|nobody|no ?one|nothing)\b/i.test(post)) return true;   // "#ad for neither, just my opinion"
  if (m === "AD" && /\b(?:thanks?|thank you|shout ?outs?|kudos|props|my|our|the|by|with)\b[^.!?\n]{0,24}$/i.test(pre) && /^\s+@?[a-z]/.test(post)) return true;      // "thanks again AD rowan.fields": an art director
  if (kind === "paid" && /^ad$/i.test(m) && (/\d\s*$|\b(?:un|non-?)paid\s*$/i.test(pre) || m === "ad" && /\b(?:the|a|an|that|new|old|every|their|his|her|those|best|favou?rite|christmas|holiday|bowl)\s+(?:[\w'’&.-]+\s+){0,3}$/i.test(pre) && !/\b(?:this|it)(?:['’]s| is)\s+(?:an?|a paid)\s+$/i.test(pre))) return true;   // "built in 200 AD", "the new Northwind ad"
  if ((tag || pre.endsWith("#")) && /\b(?:a|an|the|another|every|no|your|not|write|say|says|saying|use|using|put|add|adding|without|must|see)\s+(?:#\w+\s+(?:or|and|\/)\s+)?#?$/i.test(pre) && !/\b(?:this|it)(?:['’]s| is)\s+(?:an?)\s+$/i.test(pre)) return true;      // "my friend got a #sponsored post", "you must write #ad or #sponsored"
  if ((phrase || kind === "ambassador") && /\b(?:used to (?:work|be|partner)|back when|turn(?:ed|ing)? down|declin(?:e|ed|ing)|refus(?:e|ed|ing)|would never|i['’]d never|never (?:do|did|accept|take)|how (?:i|to|we)|(?:my|your|her|his) (?:very )?first(?: ever)?)\b[^.!?\n]{0,60}$/i.test(pre) && !/#(?:ad|sponsored|paidpartnership)\b/i.test(text)) return true;
  if (kind === "paid" && /^for\s/i.test(m) && /\b(?:(?:my|our)\s+(?:[\w'’-]+\s+){0,2}?(?:mom|mum|dad|parents|husband|wife|boyfriend|girlfriend|family|friends?|uncle|aunt|grandma|grandpa|grandparents|sister|brother|boss|job|savings|patrons|subscribers|followers|viewers)|everyone|everybody|you\s+(?:all|guys)|y['’]?all|god|whoever|them|him|her)\s+$/i.test(pre)) return true;      // "thanks to my parents for sponsoring this trip"
  if (kind === "paid" && /^pa(?:id|ying)\s+(?:me|us)/i.test(m) && /(?:\b(?:nobody|no ?one|not|never|if|wish|who|someone|somebody|anyone|they|people|you|mom|mum|dad|parents|husband|wife|boss|friends?|clients?)|n['’]t)\b[^.!?\n]{0,25}$/i.test(pre)) return true;      // "nobody paid me to say this"
  if (kind === "hosted" && /^invited by/i.test(m)) { const who = pre.match(/([\w.'’]+)\s+(?:was|were|got|is|are|been|being)\s+$/i)?.[1]; if (who && !/^(?:i|we|i['’]?ve|we['’]?ve|have|has)$/i.test(who)) return true; }
  if (kind === "paid" && /by$/i.test(m) && /^\s+(?:my|our|your)\s+(?:[\w'’-]+\s+){0,2}?(?:husband|wife|mom|mum|dad|parents|boyfriend|girlfriend|family|savings|wallet|card|account|job|anxiety|adhd|insomnia|coffee|9)\b/i.test(post)) return true;   // "sponsored by my husband's credit card"
  if (kind === "ambassador" && /^s?\s+(?:days|era|years|stint|contract|chapter|career)\b[^.!?\n]{0,40}\b(?:ended|over|behind|expired|done|finished)\b/i.test(post)) return true;
  if ((kind === "paid" || kind === "partner") && /\b(?:spons[eo]r+ed|brought to you|made possible|presented)\s+by$/i.test(m)) {                          // "sponsored by caffeine and poor decisions"
    const what = post.match(/^[:\s]+(?:(?:my|our|your|the|a|an|too|way|much|many|lots|of|some|pure|sheer|poor|bad|cold|iced|hot|strong|zero|no|one|two|three)\s+)*([a-z][a-z'’]+)(?=[\s.,!?…]|$)/)?.[1];
    if (what && isWord(what) && !COMMON_WORD_BRANDS.has(what) && !WORD_BRANDS[what] && !HOUSEHOLD[what] && !getAliases()[what] && !/^(?:team|people|folks|friends?|guys|brands?|compan(?:y|ies)|makers?|lovely|amazing|wonderful|good|great|incredible|awesome|new|official|local|one|by|with|at|me|us)$/.test(what)) return true;
  }
  if (kind === "ambassador" && (/^s?\s+(?:to|for)\s+(?:the\s+)?[A-Z]/.test(post) || /\b(?:[A-Z][a-z]+(?:ish|ese|ian|can|ench|erman|ch)|US|UK|U\.S\.|British|Iraqi|Israeli|Pakistani|Thai|Greek)\s+$/.test(pre))) return true;       // a diplomat
  if (kind === "gifted" && /^sent/i.test(m) && /\b(?:mom|mum|mama|mother|dad|father|sister|brother|husband|wife|boyfriend|girlfriend|partner|friend|bestie|grandma|grandpa|aunt|uncle|cousin|son|daughter|family|neighbou?r|roommate|parents|follower|subscriber|viewer|someone|santa|you|guys)s?\s+(?:just\s+|also\s+|even\s+|has\s+|have\s+|had\s+)*$/i.test(pre)) return true;
  if ((kind === "gifted" || kind === "hosted") && /^\s+(?:to me\s+)?(?:by\s+)?(?:my|our)\s+(?:mom|mum|mother|dad|father|sister|brother|husband|wife|boyfriend|girlfriend|friend|bestie|grandma|aunt|uncle|cousin|family|parents|in-?laws|neighbou?rs?|church|school|boss|manager|coworkers?|colleagues?|landlord)/i.test(post)) return true;
  if (kind === "gifted" && /^sent/i.test(m) && /^\s+(?:a|an|another|the)\s+(?:copyright|cease|strike|warning|invoice|bill|refund|fine|letter|e-?mail|text|dm|message|reminder|notice|survey|rejection|contract|link|photo|picture|screenshot|video|meme)\b/i.test(text.slice(s + (m.match(/^sent\s+(?:me|us)/i)?.[0].length || 0), e + 60))) return true;
  if (kind === "production" && /^commissioned\s+(?:a|the|this|for)/i.test(m) && /\b(?:i|we|he|she|they)\s+(?:have\s+|had\s+|just\s+|recently\s+)*$/i.test(pre)) return true;      // the creator is the client
  if (kind === "partner") {
    if ((/\b(?:his|her|their|whose)\s+(?:[\w'’-]+\s+){0,2}$/i.test(pre) || /\bdream\s+(?:[\w'’-]+\s+){0,2}$/i.test(pre) && (!/\b(?:my|our)\s+(?:[\w'’-]+\s+){0,2}dream\b/i.test(pre) || /\b(?:would|one day|some ?day|hopefully|manifest\w*|maybe|still|if)\b/i.test(pre + post))) && !/^(?:presented|brought|made)/i.test(m)) return true;                                                      // "his collaboration with …"
    if (/^in\b/i.test(m) && /\b(?:built|developed|engineered|tuned|manufactured|co-?developed)\s+(?:by\s+\S+\s+)?$/i.test(pre) && !/\b(?:i|we|i['’]ve|we['’]ve)\b/i.test(pre)) return true;                                   // "Tuned in collaboration with Leica, the new phone …"
    if (/^(?:collab|partnership)/i.test(m) && /\b(?:the|this)\s+(?:new\s+)?(?:[\w'’&.-]+\s+){1,4}$/i.test(pre) && /^[^.!?\n]{0,60}\b(?:is|are|has|just)\s+(?:finally\s+|now\s+|officially\s+)?(?:here|out|live|available|dropping|dropped|launching|launched|landed|arrived)\b/i.test(text.slice(e, e + 90))) return true;      // "the Northwind collaboration with Uniqlo is here"
  }
  if (kind === "partner" && /^(?:partner|team)/i.test(m) && !/^\s*(?:me|us)\b/i.test(post)) {                                             // "Northwind partnered with Tidewater": news
    const who = pre.match(/([A-Za-z0-9][\w&.'’-]*)\s+(?:has\s+|have\s+|had\s+|just\s+|recently\s+|officially\s+|is\s+|are\s+)*$/)?.[1];
    if (who && !/^(?:i|we|i['’]ve|we['’]ve|i['’]m|we['’]re|and|so|have|been|to|am|also|proudly|again)$/i.test(who) && !isWord(who.replace(/['’]\w+$/, "")) && !/\b(?:my|our)\s+[\w ]{0,20}$/i.test(pre)) return true;
  }
  return false;
}

function evidence(text: string, toks: Tok[]): Ev[] {
  const neg = [...text.matchAll(NEGATED)].map((m) => [m.index!, m.index! + m[0].length]);
  const inNeg = (s: number, e: number) => neg.some(([a, b]) => s < b + 2 && e > a - 2);
  const quotes = [...text.matchAll(/(?:^|[\s(:])["“]([^"”\n]{12,220})["”](?=[\s.,!?)]|$)/gm)].filter((m) => m[1].trim().split(/\s+/).length >= 3).map((m) => [m.index!, m.index! + m[0].length] as [number, number]);
  const inSkip = (s: number) => { const k = toks.find((x) => x.s <= s + 2 && x.e >= s); return !!k?.skip; };
  const out: Ev[] = [];
  for (const { re, kind, bare } of EVIDENCE) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const lead = m[0].length - m[0].trimStart().length; const s = m.index! + lead, e = m.index! + m[0].trimEnd().length;
      if (inNeg(s, e)) continue;
      if (notOurs(text, s, e, kind, m[0].trim(), quotes)) continue;
      if (bare && inSkip(s)) continue;                       // "AD: samlighting" in a credit block is an assistant director
      if (!out.some((o) => o.kind === kind && Math.abs(o.s - s) < 3)) out.push({ kind, s, e, text: m[0].trim(), bare });
    }
  }
  for (const f of foreignAds(text)) if (!inNeg(f.s, f.e) && !quotes.some(([a, b]) => f.s > a && f.e < b) && !out.some((o) => o.kind === "paid" && Math.abs(o.s - f.s) < 3)) out.push({ kind: "paid", ...f });
  return out.sort((a, b) => a.s - b.s);
}

// ── brand candidates ───────────────────────────────────────────
interface Cand { stem: string; name: string; handle: string | null; at: { s: number; e: number }[]; w: Record<string, number>; retailer: boolean; tag?: Kind; atPlace?: boolean; person?: boolean; obj?: { s: number; e: number } }

const PARTNER_TAG = /^#(.{1,30}?)_?(paid)?(partners?|ambassadors?|collabs?|collaborator|creators?|affiliate|sponsored)$/i;
const GENERIC_TAG_CORE = new Set("stay trip visit night hotel meal experience product products item items tickets event pr collab post review brand paid travel business media content creator official insta gym workout training running accountability life dance crime beauty fashion dog cat date study reading climbing adventure lab sales channel community education health your our my the proud new local small ugc digital video micro nano influencer lifestyle food foodie coffee tech gaming art music design photo photography home family mom dad student college black latina asian women female male plus size wellness fitness style blog blogger youtube reels fall summer spring winter holiday art artist collab art book books booktok craft diy nail hair skin skincare makeup recipe cooking cozy desk setup car auto moto outdoor hiking camping product audio film visual partnership hashtag dream good great full time fulltime parttime canadian american toronto vancouver nyc la".split(" "));

/** "BOJ" -> beautyofjoseon, "AE" -> americaneagle, "UO" -> urbanoutfitters: the initials in a partner tag against the names in the caption. */
function initialsMatch(ini: string, word: string): boolean {
  const a = ini.toLowerCase(), b = norm(word);
  if (b === a) return true;
  if (a.length < 2 || a.length > 4 || b.length < a.length + 3 || a[0] !== b[0]) return false;
  let j = 0; for (const c of b) if (c === a[j]) j++;
  return j === a.length;
}

/** Something is being sold, launched or given away: then the other side of a collab is probably a company. */
const SELLING = /\b(?:giveaways?|giving away|give\s?away|gift(?:ed|ing|card)?s?|sponsor\w*|codes?|discount|sale|launch\w*|limited edition|pre-?order|available|shop|buy|products?|brand|campaign|link in|links?|% off|sent me|reached out|collection|restock|drop(?:ping|s)?|win|winners?|paid)\b|#(?:ad|gifted|partner|sponsored)\b/i;
/** Endings a company's handle has and a person's does not. */
const OWNED = /(?:usa|global|official|hq|co|inc|shop|store|brand|brands|beauty|skincare|cosmetics|coffee|roasters?|foods?|snacks|drinks|tea|home|labs?|tech|kitchen|hotels?|apparel|clothing|supply|company|_us|_uk|_ca|\.us|\.uk|\.ca)$/i;
/** "Day 6", "Week 12": counted, not named. */
const COUNTED = /^(?:days?|weeks?|months?|years?|parts?|episodes?|chapters?|seasons?|rounds?|lessons?|steps?|levels?|grades?|class|phase|ages?|numbers?|volume|version|trimester|miles?|route|highway|over|under|room|table|studio|gate|stage|game|match|race|stop|tips?|rules?|page|issue|unit|type|size|look|outfit|recipe|question|option|category|route|exit|floor|apartment|building|terminal|platform|line|track|since|until|about|around|only|just|almost|nearly|every|another|first|last|next|super)$/;
/** What owners add around a name that was taken: drink-, shop-, weare- in front; a country, a trade or "app" behind. */
const HANDLE_START = /^(?:drink|eat|sip|get|try|shop|buy|use|go|hello|hey|weare|the|my|join|wear|love|meet|visit|play|ride|enjoy|cookwith|real|its|thisis|team)(?=[a-z0-9]{4,})/;
const HANDLE_END = /(?:us|usa|uk|ca|au|nz|anz|de|fr|eu|es|it|nl|se|dk|jp|kr|ph|sg|za|mx|br|dach|intl|global|official|hq|app|apps|co|inc|shop|store|brand|brands|beauty|skin|skincare|cosmetics|foods?|snacks?|drinks?|coffee|tea|home|life|living|studios?|labs?|tech|world|team|group|kitchen|pets?|kids|baby|fitness|wellness|health|hair|jewel(?:ry|lery)|games?|travel|hotels?|online|care)$/;
const camel = (tag: string) => tag.replace(/^#/, "").match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) || [];

export function detectInstagramV2(caption: string | null | undefined, ownHandle?: string, ctx: DetectContext = {}): IgFindingV2[] {
  const text = plainLetters(String(caption || "")).slice(0, 6000).replace(/[^\S\n]{4,}/g, "   ").replace(/(?:[^\S\n]*\n){4,}/g, "\n\n\n");      // Instagram allows 2,200 characters
  const label = (ctx.labelPartners || []).filter(Boolean);
  if (!text && !label.length) return [];
  const own = norm(ownHandle || "");
  const ALIAS = getAliases();
  const toks = tokenize(text);
  const evs = evidence(text, toks);
  const mine = [own, norm(ctx.ownName || "")].filter((x) => x.length >= 5);
  const known = (k: string): string | undefined => { const n = norm(k); if (n.length < 2) return undefined; const v = HOUSEHOLD[n] || ALIAS[n] || ALIAS[k.toLowerCase()] || ctx.brandByHandle?.(n); return v && !isNotABrand(v) ? v : undefined; };
  const commonWord = (k: string) => !RARELY_A_WORD.has(norm(k)) && (COMMON_WORD_BRANDS.has(norm(k)) || (isWord(k) && !/\d/.test(k)));

  /** First in its sentence, or right after "#ad |". */
  const opens = (k: Tok) => k.start || !!toks[k.i - 1]?.hash || /[|•·–—]\s*$/.test(text.slice(Math.max(0, k.s - 3), k.s));
  const plain = toks.filter((k) => !k.hash && !k.skip && /^[a-zà-ÿ]{4,}$/.test(k.t));
  const local = evs.some((e) => e.kind === "paid" && /^[\s#*[(【]*(?!ad\b|sponsored\b|paid\b|this\b|\[)/i.test(e.text) && (!/ad|spons|paid/i.test(e.text) || /^#?adv$/i.test(e.text)));      // the disclosure itself is not in English
  const strange = plain.length ? plain.filter((k) => !isWord(k.t)).length / plain.length : 0, bare = toks.filter((k) => !k.hash && !k.skip), english = bare.filter((k) => PROSE.test(k.low)).length;
  const script = (text.match(/[\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g) || []).length * 2 > (text.match(/[A-Za-z]/g) || []).length;      // Korean, Arabic, Thai …: whatever stands in Latin letters is a name, not a foreign word
  const foreign = !script && ((plain.length >= 8 && strange > 0.3 && english < Math.max(3, bare.length * 0.15)) || (local && strange >= 0.5 && english < 2));      // three handles in a short English caption are not another language

  const cands = new Map<string, Cand>();
  const add = (stem: string, name: string, src: string, w: number, s: number, e: number, handle: string | null = null): Cand | null => {
    if (!stem || stem.length < 2 || stem === own || (own.length >= 5 && (stem === handleStem(own)))) return null;
    if (stem.length >= 4 && !known(stem) && mine.some((x) => x.length > stem.length && (x.endsWith(stem) || x.startsWith(stem)))) return null;      // drmarlow selling "marlow" supplements
    if (isNotABrand(name) && src !== "partner_tag") return null;
    let c = cands.get(stem);
    if (!c) { c = { stem, name, handle, at: [], w: {}, retailer: RETAILERS.has(stem) }; cands.set(stem, c); }
    else if (name && (known(stem) === name || (/[A-Z]/.test(name) && !/[A-Z]/.test(c.name)))) c.name = name;
    if (handle && !c.handle) c.handle = handle;
    c.w[src] = Math.max(c.w[src] || 0, w); c.at.push({ s, e });
    return c;
  };
  const display = (h: string) => { const stem = handleStem(h), bare = h.replace(/^@/, ""), board = bare.match(/^visit(?!ors)([a-z]{3,})$/i)?.[1]; return known(bare) || known(stem) || (board ? `Visit ${cap(board)}` : "") || bare.replace(/^official[._]?(?=[a-z]{4})/, "").replace(TAIL, "").split(/[._]+/).filter(Boolean).map(cap).join(" "); };

  // 1. partner tags: #StateFarmPartner, #ChatGPT_Partner, #DellCollab, #HiggsfieldCreator
  const explicit = evs.some((e) => e.kind === "paid");
  const initials: { ini: string; k: Tok; kind: Kind }[] = [];
  for (const k of toks) if (k.hash) {
    const by = k.t.match(/^#(sponsored|paid|partnered|paidpartnership|gifted)_?(?:by|with)_?([a-z0-9][a-z0-9_]{2,29})$/i);      // "#sponsored_by_Goodnotes"
    if (by && !isNotABrand(by[2]) && !GENERIC_TAG_CORE.has(norm(by[2]))) { const paidTag = /^(?:sponsored|paid)/i.test(by[1]), g = /^gift/i.test(by[1]); const c = add(handleStem(by[2]), known(by[2]) || cap(by[2].replace(/_+/g, " ").trim()), g ? "gift_tag" : "partner_tag", g ? 90 : 100, k.s, k.e); if (c) { c.tag = paidTag ? "paid" : g ? "gifted" : "partner"; if (paidTag) evs.push({ kind: "paid", s: k.s, e: k.e, text: k.t }); } continue; }
    const m = k.t.match(PARTNER_TAG); if (!m) { const g = k.t.match(/^#gifted(?:by)?(.{3,30})$/i); if (g && !GENERIC_TAG_CORE.has(norm(g[1]))) { const st = handleStem(g[1]); const c = add(st, known(st) || cap(g[1]), "gift_tag", 90, k.s, k.e); if (c) c.tag = "gifted"; } const gm = k.t.match(/^#(.{3,30}?)_?gifted(?:me|us|it)?$/i); if (gm && !GENERIC_TAG_CORE.has(norm(gm[1])) && !isNotABrand(gm[1])) { const c = add(handleStem(gm[1]), known(gm[1]) || cap(gm[1]), "gift_tag", 90, k.s, k.e); if (c) c.tag = "gifted"; } const cw = k.t.match(/^#createdwith(.{3,30})$/i); if (cw && (known(cw[1]) || !isWord(cw[1]))) { const c = add(handleStem(cw[1]), known(cw[1]) || cap(cw[1]), "partner_tag", explicit ? 100 : 60, k.s, k.e); if (c) c.tag = "partner"; } continue; }
    if (/["“'‘]$/.test(text.slice(0, k.s)) || /^\s?\?|^\s+(?:is|are|was|keeps?)\s+(?:trending|everywhere|blowing up|going viral|viral)\b/i.test(text.slice(k.e, k.e + 40))) continue;
    const core = m[1].replace(/_+$/, ""), lc = norm(core), suf = m[3].toLowerCase();
    if (!known(lc) && (isSlogan(lc) || /^[a-z]+$/.test(core) && isActivity(lc, isWord))) continue;
    if (lc.length < 2 || GENERIC_TAG_CORE.has(lc) || /^(?:my|our|your|their|his|her|the|this|that|we|you|they|them|it|me|us|a|an|new)$/.test(lc)) continue;
    const twice = WORD_BRANDS[lc] && toks.some((x) => !x.hash && x.low === lc) ? WORD_BRANDS[lc] : undefined;      // "gap, but in corduroy #GapCreator"
    if (!twice && /^(?:creators?|collabs?|collaborator)$/.test(suf) && (/(?:content|conten|ugc|digital|video|food|travel|beauty|coffee|student|small|micro|local|music|art|style|fashion|tech|life|lifestyle|photo|reels?)$/.test(lc) || lc.length <= 4 && !known(lc))) continue;   // "#harborcontentcreator", "#abccreator"
    const soft = /^(?:creators?|collabs?|collaborator|affiliate|sponsored)$/.test(suf);
    if (soft && !twice && !known(lc) && (isWord(lc) || camel(core).every((w) => isWord(w)))) continue;             // "#coffeecreator", "#dreamcollab"
    const kind: Kind = m[2] && /^partner/.test(suf) ? "paid" : /^ambassador/.test(suf) ? "ambassador" : suf === "affiliate" ? "affiliate" : "partner";
    if (lc.length <= 4 && !twice && !known(lc)) { initials.push({ ini: lc, k, kind }); continue; }
    const c = add(handleStem(lc), twice || known(lc) || (/[A-Z].*[A-Z]/.test(core) ? camel(core).join(" ") : display(core)), "partner_tag", soft ? 90 : 100, k.s, k.e);
    if (c) c.tag = kind;
  }

  // 2. handles, known brands, domains and names in the running text
  /** The words that lead to a name in other languages: "neue Schuhe von …", "favoritkaffe från …". */
  const LEADS = /^(?:von|mit|bei|für|fuer|från|av|hos|med|fra|van|met|bij|voor|avec|chez|par|du|por|con|da|di|com|do|od|przez|z)$/;
  const PREP = /^(?:w|with|by|from|at|on|for|to|x|and|the|my|new|your|our|meet|introducing|try|trying|love|loving|via|using|wearing|ft|feat|featuring|thanks|thank|shop|buy|get|grab|use|used|check|this|these|visit|follow)$/;
  /** "thank you milkmakeup tower28 kosas": a row of mentions, led by a thank-you, a "by" or a tag. */
  const inRow = (i: number) => { let j = i - 1; while (j >= 0 && toks[j].line === toks[i].line && !toks[j].hash && handleness(toks[j]) >= 1 && /^[\s,&+]+$/.test(text.slice(toks[j].e, toks[j + 1].s))) j--; return j < i - 1 && (j < 0 || toks[j].hash || /^(?:you|to|by|ft|feat|featuring|thanks|brands?|partners?|sponsors?)$/.test(toks[j].low)); };
  for (let i = 0; i < toks.length; i++) {
    const k = toks[i]; if (k.skip || evs.some((e) => e.kind === "paid" && k.s >= e.s && k.e <= e.e && !k.hash)) continue;
    if (k.hash) {
      if (PARTNER_TAG.test(k.t)) continue;
      const body = k.t.slice(1), n = norm(body); if (n.length < 3) continue;
      const kn = known(n);
      if (kn && !(isWord(n) && !/[A-Z].*[A-Z]|^[A-Z]/.test(body) )) { add(handleStem(n), kn, "hashtag", commonWord(n) ? 15 : 35, k.s, k.e); continue; }
      const parts = camel(body); let hit = false;
      for (let len = Math.min(3, parts.length - 1); len >= 1 && !hit; len--) { const p = parts.slice(0, len).join(""); const kp = p.length >= 3 && known(p); if (kp && (!commonWord(p) || /^(?:beauty|cosmetics|skincare|makeup|coffee|home|official|usa|canada|us|partner)$/i.test(n.slice(norm(p).length)))) { add(handleStem(p), kp, "hashtag", commonWord(p) ? 38 : 25, k.s, k.e); hit = true; } }
      if (!hit && n.length >= 5 && !isWord(n) && parts.length <= 2 && !parts.every((w) => isWord(w))) add(handleStem(n), cap(body), "hashtag_unknown", 10, k.s, k.e);
      continue;
    }
    if (/^[A-Z]/.test(k.t) && INSTITUTION.test(text.slice(k.e, k.e + 24))) { k.skip = true; continue; }      // "in partnership with Lincoln High School"
    // known names of up to four words ("Hydro Flask", "The Home Depot")
    let matched = 0;
    for (let len = Math.min(4, toks.length - i); len >= 1; len--) {
      const span = toks.slice(i, i + len); if (span.some((x) => x.hash || x.skip || x.line !== k.line)) continue;
      const joined = span.map((x) => x.t).join(" "), n = norm(joined); if (n.length < 3) continue;
      const kn = known(n); if (!kn) continue;
      if (len === 1 && !k.at && EVERYDAY_USE[n]?.test(text.slice(k.e, k.e + 24))) { matched = 1; break; }
      if (len === 1) {
        // an ordinary word that is also a brand counts here only when written as a name, mid-sentence, or when it is clearly a handle
        if (commonWord(k.t) && !(k.at || k.trail || handleness(k) >= 2)) { if (!/^[A-Z]/.test(k.t) || k.start) continue; add(handleStem(n), kn, "known_word", 20, k.s, k.e); matched = 1; break; }
      } else if (span.every((x) => isWord(x.t)) && !span.every((x) => /^[A-Z0-9]/.test(x.t))) continue;   // "on running", "better help" in prose
      const c = add(handleStem(n), kn, "known", 45, k.s, span[len - 1].e, len === 1 && handleness(k) >= 1 && /^[a-z0-9._@]+$/.test(k.t) ? k.low.replace(/^@/, "") : null);
      if (c && len === 1 && handleness(k) >= 2) c.w.handle = Math.max(c.w.handle || 0, 25);
      matched = len; break;
    }
    if (matched) { i += matched - 1; continue; }
    { const n1 = toks[i + 1], n2 = toks[i + 2]; if (n1 && !n1.hash && n1.line === k.line && /^[A-ZÀ-Þ]/.test(k.t)) { if (PLACES.has(norm(k.low + n1.low))) { i += 1; continue; } if (n2 && !n2.hash && PLACES.has(norm(k.low + n1.low + n2.low))) { i += 2; continue; } } }   // "Costa Rica", "Rio de Janeiro"
    if (DOMAIN_END.test(k.low) && /^[a-z0-9.\-]+$/.test(k.low)) { const parts = k.low.split("."); const root = parts[parts.length - 2]; if (root && root.length >= 2 && !SKIP_DOMAIN.has(root)) add(handleStem(root), known(root) || cap(root), "domain", 50, k.s, k.e); continue; }
    if (NETWORK_HANDLE.test(k.low.replace(/^@/, ""))) continue;
    const prev = toks[i - 1], led = !!prev && prev.line === k.line && /^\s+$/.test(text.slice(prev.e, k.s));
    let h = handleness(k);
    if (!h && led && PREP.test(prev!.low) && /^[a-z]{4,}\.[a-z]{4,}$/.test(k.t) && !k.t.split(".").some((w) => PROSE.test(w))) h = 3;      // "booked on luxury.escapes": two plain words, but after "on" the dot is no slip
    const inPos = k.trail || (prev && prev.line === k.line && PREP.test(prev.low)) || k.at || (explicit && opens(k) && /^[a-z]/.test(k.t))
      || (!foreign && h >= 1 && inRow(i));
    if (h >= 3 || (h === 2 && (inPos || !prev || k.t.length >= 8)) || (h === 1 && !foreign && (inPos || (k.t.length >= 7 && evs.some((e) => e.kind !== "partner" && e.kind !== "ambassador" && Math.abs(e.s - k.s) <= 60))))) {
      const base = h >= 3 ? 55 : h === 2 ? 48 : !inPos || (k.trail && isCompound(norm(k.low)) && !known(k.low)) ? 30 : k.t.length >= 10 ? 42 : 36;      // "… #productivity collegeweekend": two plain words run together
      const c = add(handleStem(k.low), display(k.low), "handle", base + (k.trail ? 5 : 0), k.s, k.e, k.low.replace(/^@/, ""));
      if (c && ctx.isCreator?.(k.low.replace(/^@/, "")) && !known(k.low)) c.person = true;
      if (c && !c.person && c.stem !== norm(k.low) && known(c.stem) && !commonWord(c.stem)) c.w.known = Math.max(c.w.known || 0, 40);      // zaraman, niveabrasil: a branch of a company we know
      continue;
    }
    if (foreign && led && LEADS.test(prev!.low) && /^[a-z]{5,}$/.test(k.t) && !isWord(k.t)) { const n = toks[i + 1]; if (!n || n.hash || n.line !== k.line || /[.!?,;:)\]|\n]|\p{Extended_Pictographic}/u.test(text.slice(k.e, n.s))) { add(handleStem(k.low), display(k.low), "handle", 32, k.s, k.e, k.low); continue; } }
    { const n1 = toks[i + 1]; if (explicit && n1 && n1.line === k.line && /^\d{1,4}$/.test(n1.t) && /^[A-Z][a-z]{3,}$/.test(k.t) && !COUNTED.test(k.low) && !isNotABrand(k.t) && text.slice(k.e, n1.s) === " " && toks.some((x) => x.hash && norm(x.t) === norm(k.t + n1.t))) { const c = add(norm(k.t + n1.t), `${k.t} ${n1.t}`, "name", 38, k.s, n1.e); if (c) c.w.hashtag_unknown = 10; i += 1; continue; } }      // "Battlefield 6 … #Battlefield6"
    // a capitalised word the dictionary does not know, mid-sentence: "the Cricut StickerPix", "Cortizone-10"
    if (/^[A-Z][A-Za-z0-9'’&\-]{2,}$/.test(k.t) && !(foreign && local) && !/^[A-Z]{2,}s$/.test(k.t) && !isWord(k.t.replace(/[-\d]+$/, "")) && !/^[A-Z]{2,}$/.test(k.t.replace(/[^A-Za-z]/g, ""))) add(handleStem(k.t.replace(/['’]s?$/, "")), k.t.replace(/['’]s?$/, ""), "name", k.start ? 26 : 38, k.s, k.e);
  }

  for (const m of text.matchAll(MADE_FOR)) {
    const end = m.index! + m[0].length, first = toks.find((x) => x.s >= end - 1);
    if (!first || first.skip || first.hash || first.s > end + 1) continue;
    const site = DOMAIN_END.test(first.low) && /^[a-z0-9.\-]+$/.test(first.low) ? first.low.split(".").slice(-2)[0] : "";
    if (site ? SKIP_DOMAIN.has(site) : !(handleness(first) >= 1 || (known(first.t) && !commonWord(first.t)))) continue;
    if (add(handleStem(site || first.low), site ? known(site) || cap(site) : display(first.low), "phrase_production", 70, first.s, first.e, !site && /^[a-z0-9._@]+$/.test(first.t) ? first.low.replace(/^@/, "") : null)) evs.push({ kind: "production", s: m.index!, e: end, text: m[0].trim() });
  }
  evs.sort((a, b) => a.s - b.s);

  for (const c of cands.values()) { const tags = new Set(toks.filter((k) => k.hash && c.stem.length >= 4 && norm(k.t).includes(c.stem)).map((k) => norm(k.t))); if (tags.size >= 2 && !commonWord(c.stem) && (known(c.stem) || !isCompound(c.stem))) c.w.hashtags_many = 34; }

  const titled = (() => { const w = toks.filter((k) => !k.hash && /^[A-Za-z]{3,}$/.test(k.t)); return w.length >= 6 && w.filter((k) => /^[A-Z]/.test(k.t)).length / w.length > 0.5; })();
  if (evs.length && !titled) for (let i = 0; i < toks.length; i++) {
    const run: Tok[] = []; for (let j = i; j < toks.length && run.length < 4; j++) { const n = toks[j]; if (n.hash || n.skip || !/^[A-Z][A-Za-z0-9'’&]+$/.test(n.t) || (run.length && (n.line !== run[0].line || !/^\s+$/.test(text.slice(run[run.length - 1].e, n.s))))) break; run.push(n); }
    if (run.length < 2) continue; i += run.length - 1;
    const f = run[0], caps = /^[A-Z]{4,}$/.test(f.t) && !isWord(f.t); if (f.start && !caps || EVERYDAY_USE[f.low]?.test(text.slice(f.e, f.e + 24))) continue;
    const nm = caps ? f.t : run.map((x) => x.t).join(" ").replace(/['’]s$/, ""); if (PLACES.has(norm(nm)) || PLACES.has(run[0].low + run[1].low) || run.every((x) => PLACES.has(x.low))) continue; if (isNotABrand(nm) || run.every((x) => /^[A-Z]{2,}$/.test(x.t)) && !caps) continue;
    if (![...cands.values()].some((c) => c.at.some((a) => a.s < run[run.length - 1].e && a.e > f.s))) add(norm(nm), nm, "title", caps ? 34 : 28, f.s, run[run.length - 1].e);
  }

  if (explicit) for (const k of toks) { if (k.hash || k.skip || !/^[a-z]{4,}$/.test(k.t) || !COMMON_WORD_BRANDS.has(k.low)) continue; const kn = known(k.low), all = toks.filter((x) => !x.hash && x.low === k.low); if (kn && all.length >= 2 && !cands.has(k.low)) for (const x of all) add(k.low, kn, "known_word", 28, x.s, x.e); }

  /** One capitalised word, seen once, that nothing else in the caption backs up: "Odette", "Klaris". */
  const onlyAName = (c: Cand) => /^[A-ZÀ-Þ][a-zà-ÿ]+$/.test(c.name) && /[A-ZÀ-Þ]/.test(text[c.at[0].s]) && !c.w.handle && !c.w.known && !c.w.known_word && !c.w.domain && !c.w.hashtag && !c.w.hashtag_unknown && !c.w.hashtags_many && !c.w.partner_tag && !c.w.gift_tag && !c.w.title && new Set(c.at.map((a) => a.s)).size < 2 && !toks.some((k) => k.hash && c.stem.length >= 4 && norm(k.t).includes(c.stem));

  // "obsessed with ring #ad", "thanks to gap for", "bear makes mornings easier": everyday words that are also companies.
  // Read as one only in a paid caption, and only where the sentence treats them as a name.
  if (explicit) for (let i = 0; i < toks.length; i++) {
    const k = toks[i]; if (k.hash || k.skip || !/^[a-z]{3,}$/.test(k.t) || RARELY_A_WORD.has(k.low)) continue;
    const kn = commonWord(k.low) ? known(k.low) || WORD_BRANDS[k.low] : undefined; if (!kn || !COMMON_WORD_BRANDS.has(k.low) && !WORD_BRANDS[k.low]) continue;
    const p1 = toks[i - 1], n1 = toks[i + 1], sameLine = (a?: Tok) => !!a && a.line === k.line;
    const gap = n1 && sameLine(n1) ? text.slice(k.e, n1.s) : "\n", closes = !n1 || !sameLine(n1) || n1.hash || /[.!?,;:)\]|\n…]|\p{Extended_Pictographic}/u.test(gap);
    if (k.low === "nothing" && !k.trail) continue;                                                          // "with nothing but"
    const asName = closes || /^(?:is|are|was|has|have|had|just|for|to|on|so|because|this|these|my|now|makes|made|sent|knows|came|dropped|launched|does|did|really|keeps|gets|lets|helps|got|gave|we|i|you|when|while|since|but|it|they)$/.test(n1.low);
    if (!asName) continue;
    const led = sameLine(p1) && !/[.!?]/.test(text.slice(p1.e, k.s)) ? (/^(?:to|you)$/.test(p1.low) && /\b(?:thanks to|thank you(?: to)?)\s*$/i.test(text.slice(Math.max(0, k.s - 20), k.s)) ? 62 : /^(?:with|w|x|by|ft|feat|featuring|introducing|meet)$/.test(p1.low) ? 36 : /^from$/.test(p1.low) ? 34 : 0) : 0;
    const w = k.trail ? 58 : led || (opens(k) && !closes && /^(?:is|has|just|makes|made|sent|knows|dropped|launched|keeps|gets|lets|helps|got|gave|really)$/.test(n1!.low) ? 30 : 0);
    if (w) add(k.low, kn, w >= 58 ? "word_named" : "known_word", w, k.s, k.e);
  }

  // "knits at home hm #ad", "new in at hm": a company that is only two letters long
  if (explicit) for (const k of toks) {
    if (!k.hash && !k.skip && /^(?:LG|HP)$/.test(k.t)) add(k.low, HOUSEHOLD[k.low], "known_word", 40, k.s, k.e);
    if (k.hash || k.skip || !/^(?:hm|hp|lg)$/.test(k.t)) continue; const p = toks[k.i - 1], n = toks[k.i + 1];
    if (n?.hash || k.trail || p && p.line === k.line && /^(?:with|from|by|at|to|x)$/.test(p.low)) add(k.low, HOUSEHOLD[k.low], "word_named", 58, k.s, k.e);
  }

  // 3. the object of a disclosure phrase is the brand: "sponsored by X", "thanks to X for commissioning"
  const OBJ: { re: RegExp; kind: Kind | null; w: number }[] = [
    { re: /\b(?:paid|sponsored)\s+(?:partnership|collab(?:oration)?|promotion|partner|by|content|post|ad)\s*(?:with|by|for|from)?\s+/gi, kind: "paid", w: 90 },
    { re: /\bthis is an? (?:paid )?ad\s+(?:for|with|by)\s+/gi, kind: "paid", w: 90 },
    { re: /(?:^|\n)[^\w\n]*(?:today['’]s\s+|video\s+|post\s+)?sponsor\s*[:：]\s*|\b(?:today['’]s|this\s+(?:video|reel|post|week|episode)['’]s)\s+sponsor\s*(?:is\s+|,\s*|[:–-]\s*)?/gi, kind: "paid", w: 90 },
    { re: /wsp[óo][łl]prac[aęąy]\s+reklamow\w*\s+z\s+|#i[şs]birli[ğg]i\s+(?=@?[\w.]+\s+ile(?:\s|$))/gi, kind: "paid", w: 90 },
    { re: /kaupallinen\s+yhteisty[öo]\s*:\s*(?=@?[a-z0-9._]{5,}(?:\s|$))/gi, kind: "paid", w: 90 },
    { re: /\bface\s+of\s+(?=@?[A-Za-z0-9])/gi, kind: "ambassador", w: 75 },
    { re: /\b(?:covered|comped|paid\s+for)\s+by\s+/gi, kind: "hosted", w: 75 },
    { re: /\b(?:collection|capsule|line)\s+with\s+/gi, kind: "partner", w: 75 },
    { re: /\b(?:in\s+(?:proud\s+|official\s+)?partnership\s+with|partner(?:ed|ing|s|ship)?\s+(?:up\s+)?with|in\s+collab(?:oration)?\s+with|collab(?:orat(?:ed|ing|e|ion))?\s+with|team(?:ed|ing)?\s+up\s+with|brought to you by|made possible by|presented by)\s+/gi, kind: "partner", w: 75 },
    { re: /\b(?:gifted|hosted|invited|commissioned|sent to me|provided)\s+(?:by|from)\s+/gi, kind: "gifted", w: 75 },
    { re: /\b(?:gesponsert\s+von|sponsoris[ée]e?\s+par|patrocinad[oa]\s+por|sponsorizzato\s+da|gesponsord\s+door|(?:bezahlte\s+(?:partnerschaft|kooperation)|partenariat\s+r[ée]mun[ée]r[ée]|collaboration\s+commerciale|colaboraci[óo]n\s+pagada|parceria\s+paga|betaalde\s+samenwerking)\s+(?:mit|avec|con|com|met))\s+/gi, kind: "paid", w: 90 },
    { re: /\b(?:in\s+(?:kooperation|zusammenarbeit)\s+mit|en\s+(?:partenariat|collaboration)\s+avec|en\s+colaboraci[óo]n\s+con|em\s+parceria\s+com|in\s+collaborazione\s+con|in\s+samenwerking\s+met)\s+/gi, kind: "partner", w: 75 },
    { re: /\b(?:thanks?(?: you)?|shout ?out|ty|tysm)\s+(?:so much\s+|very much\s+|again\s+)?(?:to\s+)?/gi, kind: null, w: 40 },
  ];
  for (const { re, kind, w } of OBJ) for (const m of text.matchAll(re)) {
    let end = m.index! + m[0].length;
    const lead = text.slice(end).match(/^(?:(?:me|us|yours truly)\s*(?:&|and|x|\+)\s*)?(?:(?:our|my|the|these|those|your)\s+)?(?:(?:very|so|most)\s+)?(?:(?:lovely|amazing|wonderful|incredible|good|dear|new|old|awesome|talented|brilliant|kind|sweet|beautiful)\s+)?(?:(?:friends|team|people|folks|humans|girls|guys|peeps|fam|crew|gang)\s+(?:at|over at|from|behind|of)\s+|one of (?:my|our|the)\s+(?:\w+\s+){1,5}?(?:brands?|companies|shops?)[,:]?\s+)?/i); if (lead) end += lead[0].length;
    const first = toks.find((x) => x.s >= end - 1); if (!first || first.skip || first.hash && !known(first.t.slice(1)) || first.s > end + 3) continue;
    let k2 = kind, w2 = w;
    if (!kind) {                                                                                         // "thank you X for sending / hosting / commissioning / sponsoring"
      const why = text.slice(first.e, first.e + 70).match(/^[^.!?\n#]{0,45}?\bfor\s+(?:so\s+\w+\s+)?(sponsoring|partnering|supporting|sending|gifting|providing|having|hosting|inviting|commissioning|trusting|the invite|the gift)/i)?.[1]?.toLowerCase();
      if (why) { k2 = /sponsor|partner|support/.test(why) ? "paid" : /send|gift|provid/.test(why) ? "gifted" : /commission|trust/.test(why) ? "production" : "hosted"; w2 = 80; }
    }
    let c = [...cands.values()].find((x) => x.at.some((a) => a.s <= first.s && a.e >= first.e));
    if (!c && !kind && k2 === "paid") {                                                                  // "thanks to corsair for sponsoring": whoever stands between the two is the sponsor, an everyday word or not
      const who = text.slice(first.s).match(/^([^.!?\n#]{2,40}?)\s+for\s+(?:kindly\s+|generously\s+)?sponsoring\b/i)?.[1]?.trim(), nm = who && !isNotABrand(who) ? known(who) || (/\s/.test(who) ? (/^[A-Z0-9]/.test(who) ? who : "") : /^[a-z]/.test(who) && isWord(who) ? "" : display(who)) : "";
      if (nm) c = add(norm(nm), nm, "phrase_paid", 90, first.s, first.s + who!.length) || undefined;
    }
    // "thank you to Hana, Beth and Jason for having us": people, unless one of them is a brand we know or a handle
    const listed = !kind && k2 !== "paid" && k2 !== "gifted" ? text.slice(first.s, first.s + 80).match(NAME_LIST)?.[0].length || 0 : 0;
    if (listed) for (const x of cands.values()) if (x.at.some((a) => a.s >= first.s && a.s < first.s + listed) && onlyAName(x)) x.person = true;
    if (c && !kind && onlyAName(c) && (listed || k2 === "hosted")) { c.person = true; continue; }
    if (!c && !kind && (/^[a-z0-9._]+$/.test(first.t) || /^[A-Z][A-Z0-9]{4,}$/.test(first.t) && !/^[^\n]*[A-Z]{3,}\s+[A-Z]{2,}/.test(text.slice(first.e, first.e + 40))) && !isWord(first.t) && !foreign) c = add(handleStem(first.low), known(first.low) || (/[a-z]/.test(first.t) ? display(first.low) : first.t), "handle", 42, first.s, first.e, first.low) || undefined;
    if (c && !kind && /^[^.!?\n#]{0,40}\b(?:photos?|pictures?|pics|shots|photography|feature|edit)\b/i.test(text.slice(first.e, first.e + 60))) { c.person = !known(c.stem); continue; }   // "thank you tidewaterphotos for the awesome pictures"
    if (c && k2 === "partner" && /collab/i.test(m[0]) && onlyAName(c)) w2 = 40;                          // "collaborated with Odette": a person until something else says brand
    if (c && kind && !c.w.known && c.name === first.t) { const amp = text.slice(first.e).match(/^ & ([A-Z][\w'’]+)/); if (amp) c.name += ` & ${amp[1]}`; }      // "partnering with the Joss & Main team"
    if (c) { c.w[k2 ? `phrase_${k2}` : "thanked"] = w2; if (k2) c.obj ||= { s: first.s, e: first.e }; continue; }
    if (kind && /^[A-Z]/.test(first.t) && !isNotABrand(first.t)) {                                         // "partnered with Soma Water": take the run of capitals
      const run = [first]; for (let j = first.i + 1; j < toks.length && run.length < 4; j++) { const n = toks[j]; if (n.line !== first.line || n.hash || !/^[A-Z0-9&]/.test(n.t) || /^I(?:['’]\w+)?$/.test(n.t) || /[.!?,;:]/.test(text.slice(run[run.length - 1].e, n.s))) break; run.push(n); }
      const nm = text.slice(first.s, run[run.length - 1].e).replace(/\s+/g, " ").replace(/['’]s$/, ""); if (!isNotABrand(nm)) add(norm(nm), nm, `phrase_${kind}`, w - (run.length === 1 && kind !== "paid" ? 35 : 10), first.s, run[run.length - 1].e);
    } else if (kind && !isWord(first.t) && first.t.length >= 3) add(handleStem(first.low), display(first.low), `phrase_${kind}`, w, first.s, first.e, first.low);
  }

  // "Northwind partnered with me", "northwind reached out to work with us": here the brand comes first
  for (const m of text.matchAll(/([A-Za-z0-9][\w&.'’-]*)\s+(?:(?:has|have|just|recently|kindly|also|officially)\s+)*(?:partnered|teamed up|collaborated|collabed)\s+with\s+(?:me|us)\b|([A-Za-z0-9][\w&.'’-]*)\s+(?:(?:has|have|is|are|just|recently|kindly|also|generously)\s+)*(?:(?:paid|paying)\s+(?:me|us)\s+to\s+(?:show|share|tell|talk|say|make|post|try|test|create|promote|film|wear|review|feature)\b|sponsored\s+(?:this|today['’]s|my|our)\s+(?:video|reel|post|content|series|episode|vlog|giveaway|trip|stay|recipe|project|look)\b)/gi)) {
    const k = toks.find((x) => x.e >= m.index! + (m[1] || m[2]).length && x.s <= m.index!); if (!k || k.hash || k.skip) continue;
    let c = [...cands.values()].find((x) => x.at.some((a) => a.s <= k.s && a.e >= k.e));
    if (!c && !isWord(k.t) && !isNotABrand(k.t)) c = add(handleStem(k.low), display(k.low), "name", 38, k.s, k.e) || undefined;
    if (c) { c.w[m[2] ? "phrase_paid" : "phrase_partner"] = m[2] ? 90 : 75; c.obj ||= { s: k.s, e: k.e }; }
  }

  // "thanks for hosting me northwindhotels": the name comes after the favour
  for (const m of text.matchAll(/\b(?:thanks?(?: you)?|ty|tysm|grateful)\s+(?:so much\s+|again\s+)?for\s+(having|hosting|inviting|sponsoring|sending|gifting)\s+(?:me|us)\s*[,:]?\s+(?=@?[A-Za-z0-9])/gi)) {
    const end = m.index! + m[0].length, k = toks.find((x) => x.s >= end - 1); if (!k || k.s > end + 1 || k.hash || k.skip || !(known(k.t) && !commonWord(k.t) || handleness(k) >= 2 || /[a-z][A-Z]|[A-Z]{2}[a-z]/.test(k.t))) continue;
    const c = [...cands.values()].find((x) => x.at.some((a) => a.s <= k.s && a.e >= k.e)) || add(handleStem(k.low), display(k.t), "handle", 48, k.s, k.e, k.low.replace(/^@/, "")), why = m[1].toLowerCase();
    if (c) { c.w[`phrase_${why === "sponsoring" ? "paid" : /send|gift/.test(why) ? "gifted" : "hosted"}`] = 80; c.obj ||= { s: k.s, e: k.e }; }
  }

  // 4. partner tags that are only initials: match them to a name in the same caption
  for (const { ini, k, kind } of initials) {
    const fit = [...cands.values()].filter((c) => !c.person && initialsMatch(ini, c.stem)).sort((a, b) => total(b) - total(a))[0]
      || [...cands.values()].filter((c) => !c.person && kind === "ambassador" && c.stem[0] === ini[0] && c.w.known).sort((a, b) => total(b) - total(a))[0];
    if (fit) { fit.w.partner_tag = 100; fit.tag = kind; fit.at.push({ s: k.s, e: k.e }); if (fit.stem === ini) fit.name = known(ini) || ini.toUpperCase(); }
    else {
      const near = toks.filter((x) => !x.hash && !x.skip && norm(x.t).length >= 6 && handleness(x) >= 1 && initialsMatch(ini, x.t)).sort((a, b) => Math.abs(a.s - k.s) - Math.abs(b.s - k.s))[0];      // "michaelkors #mkpartner"
      const c = near ? add(handleStem(near.low), !known(near.low) && ini.length >= 4 && norm(near.t).startsWith(ini) ? cap(ini) : display(near.low), "partner_tag", known(near.low) ? 100 : 62, near.s, near.e, near.low.replace(/^@/, "")) : add(ini, ini.toUpperCase(), "partner_tag", 62, k.s, k.e); if (c) { c.tag = kind; if (near) c.at.push({ s: k.s, e: k.e }); }
    }
  }

  /** How the caption itself writes a run-together name: tidewatersupply -> "Tidewater Supply". */
  const written = (stem: string): string | undefined => {
    for (let i = 0; i < toks.length; i++) for (let n = 2, j = norm(toks[i].t).length; n <= 5 && i + n <= toks.length; n++) {
      const run = toks.slice(i, i + n), last = run[n - 1]; if (toks[i].hash || last.hash || last.line !== toks[i].line) break;
      j += norm(last.t).length; if (j > stem.length) break;
      if (j === stem.length && norm(run.map((x) => x.t).join("")) === stem) return run.map((x) => (/^[a-z]/.test(x.t) && !/^(?:of|and|the|by|for|in)$/.test(x.t) ? cap(x.t) : x.t)).join(" ");
    }
    return undefined;
  };
  for (const c of cands.values()) if (!c.w.known && (c.w.handle || c.w.partner_tag) && !/\s/.test(c.name)) c.name = written(c.stem) || c.name;
  // "drinkgoodpeels … #GoodPeels", "the new Minus196 … minus196au": the caption says the name again without what the owner had to
  // add to get the handle. Two sources, and the better spelling.
  for (const c of [...cands.values()]) {
    const repeats = !!c.handle && c.name === cap(c.handle);                                              // learned from the handle itself: "Joindeleteme"
    if (!c.handle || c.w.partner_tag || (repeats ? !c.w.known && !c.w.handle : !c.w.handle || c.w.known)) continue;
    const raw = norm(c.handle), bare = raw.replace(HANDLE_START, ""), shorter = [...new Set([c.stem, raw.replace(HANDLE_END, ""), bare, bare.replace(HANDLE_END, "")])].filter((v) => v.length >= 4 && v !== own);
    for (const v of shorter.sort((a, b) => b.length - a.length)) {
      const board = raw.startsWith("visit") && v === raw.slice(5).replace(v.length < raw.length - 5 ? HANDLE_END : /$^/, "");      // a tourist board: visitmaine is Visit Maine, not Maine
      const alias = !board && v !== c.stem && v.length >= 5 ? known(v) : undefined;
      const tag = toks.find((k) => k.hash && (norm(k.t) === v || (v.length >= 5 && norm(k.t).startsWith(v)))), inText = v !== c.stem || !c.w.name ? written(v) || toks.find((k) => !k.hash && norm(k.t) === v && norm(k.t) !== raw && /^[A-Z]/.test(k.t))?.t : undefined;
      if (!alias && !tag && !inText) continue;
      if (v === c.stem && !inText && c.w.hashtags_many) break;
      const spelled = tag && norm(tag.t) === v && /[A-Z].*[A-Z]/.test(tag.t.slice(1)) && /[a-z]/.test(tag.t) ? camel(tag.t).join(" ") : undefined;
      if (alias) c.w.known = 40; else c.w.echo = 34;
      c.name = (board ? "Visit " : "") + (alias || inText || spelled || (v !== c.stem ? cap(v) : c.name));
      const twin = !board && v !== c.stem ? cands.get(v) || (alias ? cands.get(handleStem(norm(alias))) : undefined) : undefined;
      if (twin && twin !== c) {                                                                          // the same company twice: once by its handle, once by its name or tag
        const [keep, drop] = twin.w.partner_tag || twin.w.gift_tag ? [twin, c] : [c, twin];
        for (const [s, w] of Object.entries(drop.w)) if (s !== "hashtag_unknown") keep.w[s] = Math.max(keep.w[s] || 0, w);
        keep.at.push(...drop.at); keep.handle ||= drop.handle; cands.delete(drop.stem);
      }
      break;
    }
  }

  // merge "beautyofjoseon" (handle) with "Beauty of Joseon" (name), and a short brand with its longer product tag
  for (const a of [...cands.values()]) for (const b of [...cands.values()]) {
    if (a === b || !cands.has(a.stem) || !cands.has(b.stem)) continue;
    if (a.stem.length >= 4 && b.stem.length > a.stem.length && b.stem.startsWith(a.stem) && !known(a.stem) && !known(b.stem)) {   // "Korn Ferry" beside kornferry: the caption writes the long name out, so the short piece belongs to it
      const full = a.w.handle || (a.w.partner_tag && !b.w.handle) ? "" : written(b.stem) || (b.w.partner_tag && /\s/.test(b.name) ? b.name : "");      // "#PolaroidMod" is a product, the tag names Polaroid
      if (full) { for (const [s, w] of Object.entries(a.w)) if (s !== "title") b.w[s] = Math.max(b.w[s] || 0, w); b.at.push(...a.at); if (a.tag && !b.tag) b.tag = a.tag; if (!b.handle) b.handle = a.handle; b.name = full; cands.delete(a.stem); continue; }
    }
    if (a.stem.length >= 4 && b.stem.length > a.stem.length && b.stem.startsWith(a.stem) && (b.w.hashtag_unknown || b.w.handle || b.w.name || b.w.domain) && !b.w.known && !(known(b.stem))) {
      for (const [s, w] of Object.entries(b.w)) a.w[s] = Math.max(a.w[s] || 0, w); a.at.push(...b.at); if (!a.handle) a.handle = b.handle; if (b.tag && !a.tag) a.tag = b.tag; cands.delete(b.stem);
    }
  }

  // "Klaris Craft Ice Makers" beside craftklaris: a product name built from the handle's own words backs the handle up
  for (const t of [...cands.values()]) { if (!t.w.title && !t.w.name || t.w.handle || t.w.known) continue; const ws = t.name.toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length >= 4); const h = [...cands.values()].find((c) => c !== t && c.w.handle && ws.some((x) => c.stem.includes(x))); if (h) { h.w.name = Math.max(h.w.name || 0, 34); h.at.push(...t.at); cands.delete(t.stem); } }

  // ── decide ─────────────────────────────────────────────────
  function total(c: Cand): number {
    let w = 0; const v = Object.values(c.w).sort((x, y) => y - x); v.forEach((x, i) => { w += i === 0 ? x : x * 0.45; });     // a second independent source counts, but not in full
    return w + Math.min(2, c.at.length - 1) * 5;
  }
  const near = (c: Cand, kinds: Kind[]) => { let d = Infinity; for (const e of evs) if (kinds.includes(e.kind)) for (const a of c.at) d = Math.min(d, a.s >= e.e ? a.s - e.e : e.s >= a.e ? e.s - a.e : 0); return d; };
  const snippet = (s: number, e: number) => { let a = Math.max(0, s - 40), b = Math.min(text.length, e + 60); while (a > 0 && !/\s/.test(text[a - 1])) a--; while (b < text.length && !/\s/.test(text[b])) b++; return (a > 0 ? "…" : "") + text.slice(a, b).replace(/\s+/g, " ").trim() + (b < text.length ? "…" : ""); };
  const MASS = new Set(MASS_SPONSOR_BRANDS);
  const out: IgFindingV2[] = [];
  const push = (c: { name: string; stem: string; handle: string | null; w?: Record<string, number> }, type: string, score: number, labelC: "High" | "Medium" | "Low", rel: Relationship, review: boolean, ev: string) =>
    out.push({ brand: c.name, type, score, label: labelC, evidence: ev.slice(0, 220), isMassSponsor: MASS.has(c.name.toLowerCase()), relationship: rel, review, handle: c.handle, sources: Object.entries(c.w || { label: 100 }).sort((a, b) => b[1] - a[1]).map(([k]) => k) });

  // the platform's own label settles it: who the partner is, and that it was declared as paid
  const labelled = new Set<string>();
  for (const h of label) { const st = handleStem(h); labelled.add(st); const c = cands.get(st); push({ name: display(h), stem: st, handle: h.toLowerCase().replace(/^@/, "") }, "Paid - Instagram label", 10, "High", "confirmed_paid", false, c ? snippet(c.at[0].s, c.at[0].e) : `Paid partnership label: ${h}`); }

  // "shop at Walmart", "from Subway", "available at Sephora": where to buy, not who paid
  for (const c of cands.values()) if (!c.w.partner_tag && !Object.keys(c.w).some((k) => k.startsWith("phrase_paid") || k.startsWith("phrase_partner"))) { const place = (a: { s: number }) => /\b(?:at|from|on|in|via|through|to|into)\s+(?:your\s+local\s+|a\s+|any\s+|the\s+)?@?$/i.test(text.slice(Math.max(0, a.s - 24), a.s)) && !/\b(?:(?:look|looking|looks) at|(?:thanks|thank you|shout ?out|cheers|kudos|props|credit)(?: so much| again)? to) (?:the\s+)?@?$/i.test(text.slice(Math.max(0, a.s - 30), a.s)); c.atPlace = c.retailer ? c.at.some(place) : c.at.every(place); }

  const pool = [...cands.values()].filter((c) => !c.person && !labelled.has(c.stem));
  // "zorvexhair gloss understood the assignment tessabelhair ida_moore": a row of handles that closes a line, while another handle stands in the sentence
  const credits = new Set<string>();
  { const row = new Set<Cand>(), prose = new Set<Cand>(), odd = (k?: Tok) => !!k && !k.hash && !k.skip && handleness(k) >= 1, joined = (a: Tok, b?: Tok) => odd(b) && a.line === b!.line && /^\s+$/.test(text.slice(a.e, b!.s));
    for (let i = 0; i < toks.length; i++) {
      if (!odd(toks[i])) continue;
      let j = i; while (joined(toks[j], toks[j + 1])) j++;
      const after = toks[j + 1], closes = !after || after.line !== toks[j].line || after.hash;
      for (const c of pool) if (c.w.handle && c.at.some((a) => a.s >= toks[i].s && a.e <= toks[j].e)) (closes && j > i ? row : closes ? new Set<Cand>() : prose).add(c);
      i = j;
    }
    if ([...prose].some((c) => !row.has(c))) for (const c of row) if (!prose.has(c) && !c.w.known && !c.w.echo && !c.w.hashtags_many) credits.add(c.stem); }
  const tagged = pool.filter((c) => c.w.partner_tag || c.w.gift_tag);
  /** "packing my Samsonite with wanderlyn cubes": a company we know, only written out, beside an account somebody took the trouble to tag. */
  const inPassing = (c: Cand) => !!c.w.known && !c.handle && Object.keys(c.w).every((k) => k === "known") && c.at.every((a) => /\b(?:my|our|his|her|their|in|into|on|next to|beside|flying|instead of|better than|beats?)\s+(?:my\s+|our\s+|the\s+)?$/i.test(text.slice(Math.max(0, a.s - 24), a.s)))
    && pool.some((d) => d !== c && (d.w.handle || 0) >= 36 && !/s$/.test(d.stem) && !d.w.known && !d.atPlace && !credits.has(d.stem) && !isPerson(d.handle || d.name));
  const paid = evs.filter((e) => e.kind === "paid"), hasPaid = paid.length > 0;
  const rank = (kinds: Kind[]) => pool.filter((c) => !tagged.includes(c)).map((c) => {
    const d = near(c, kinds); let sc = total(c) + (d <= 60 ? 15 : d <= 160 ? 10 : d <= 400 ? 5 : 0) + (kinds[0] === "gifted" && d <= 45 ? 22 : 0);
    if (c.retailer && c.atPlace) sc -= 45; else if (c.retailer) sc -= 15; else if (c.atPlace && pool.length > 1) sc -= 18;
    if (Object.keys(c.w).every((k) => k === "hashtag_unknown")) sc -= 5;
    if (pool.length > 1 && !c.w.handle && c.at.some((a) => RIVAL.test(text.slice(Math.max(0, a.s - 70), a.s)))) sc -= 22;      // "I've tried Notion, and many others"
    if (credits.has(c.stem)) sc -= 22;
    if (inPassing(c)) sc -= 14;
    if (pool.length > 1 && onlyAName(c) && isPerson(c.name)) sc -= 16;                                     // "an evening with Odette … zorvexbaby #ad"
    return { c, sc, d };
  }).sort((a, b) => b.sc - a.sc);
  const RELOF: Record<Kind, Relationship> = { paid: "confirmed_paid", partner: "disclosed_partnership", affiliate: "affiliate", gifted: "gifted", hosted: "gifted", production: "commercial_production", ambassador: "ambassador" };
  const used = new Set<string>();

  for (const c of tagged) {
    const kind = c.tag || "partner"; const a = c.at.find((x) => /partner|ambassador|collab|creator|gifted/i.test(text.slice(x.s, x.e))) || c.at[0]; used.add(c.stem);
    const vague = c.w.partner_tag === 62;                                                     // "#HMGPartner" and nothing in the caption to say who that is
    if (kind === "gifted") push(c, "Gifted / PR", 4, "Medium", "gifted", false, snippet(a.s, a.e));
    else push(c, "Paid - explicit", vague ? 6 : 8, vague ? "Medium" : "High", hasPaid ? "confirmed_paid" : RELOF[kind], vague, snippet(a.s, a.e));
  }

  if (!tagged.length || (hasPaid && !tagged.some((c) => c.w.partner_tag))) {
    const kinds: Kind[] = hasPaid ? ["paid"] : evs.some((e) => e.kind === "partner") ? ["partner"] : evs.some((e) => e.kind === "production") ? ["production"] : evs.some((e) => e.kind === "ambassador") ? ["ambassador"] : evs.some((e) => e.kind === "affiliate") ? ["affiliate"] : evs.some((e) => e.kind === "gifted") ? ["gifted"] : evs.some((e) => e.kind === "hosted") ? ["hosted"] : [];
    const kind = kinds[0]; const e0 = kind ? evs.find((e) => e.kind === kind)! : null;
    const list = rank(kinds.length ? kinds : ["paid"]); const top = list[0];
    if (kind && e0 && !label.length) {
      const ev = (c?: Cand) => { if (!c) return snippet(e0.s, e0.e); const a = c.at.reduce((x, y) => Math.abs(y.s - e0.s) < Math.abs(x.s - e0.s) ? y : x); return Math.abs(a.s - e0.s) <= 140 ? snippet(Math.min(a.s, e0.s), Math.max(a.e, e0.e)) : `${snippet(e0.s, e0.e)} … ${snippet(a.s, a.e)}`; };
      const runnerUp = list[1]?.sc ?? 0;
      const strong = (sc: number, c: Cand) => {
        if (inPassing(c)) return false;
        if (c.w.word_named) return true;
        if (c.w.name && c.w.hashtag_unknown && sc - runnerUp >= 6) return true;                                          // an unusual name with a tag of its own
        if (kind !== "paid" && onlyAName(c)) return false;                                                                // a lone name after "thanks to": could be a person
        const n = Object.keys(c.w).length, phrase = Object.keys(c.w).some((k) => k.startsWith("phrase_"));
        if (sc >= 62 && (c.w.known || c.w.handle >= 48 || c.w.domain || phrase || n >= 2)) return true;
        if (sc >= 52 && n >= 2 && (c.w.handle || c.w.known || c.w.hashtags_many) && sc - runnerUp >= 6) return true;       // two independent sources agree
        if (c.w.known && near(c, kinds) <= 160 && sc - runnerUp >= 8) return true;                                          // a brand we know, right beside the disclosure
        if (kind === "paid" && c.w.handle && (c.handle || "").length >= 8 && runnerUp < 24 && !isCompound(norm(c.handle || ""))) return true;      // one handle, and nothing else it could be. "afterschool snacks" is not one
        return !!c.w.handle && sc >= 48 && runnerUp < 30;                                                                 // the only name in the post
      };
      if (top && top.sc >= 24) {
        const { c, sc } = top; used.add(c.stem); const sure = !!strong(sc, c);
        if (kind === "paid") sure ? push(c, "Paid - explicit", 8, "High", "confirmed_paid", false, ev(c)) : push({ ...c, name: `${c.name} (?)` }, "Paid - brand guessed (verify)", 5, "Medium", "confirmed_paid", true, ev(c));
        else if (kind === "partner") {
          const phr = Object.keys(c.w).some((k) => k.startsWith("phrase_partner"));
          // "a collab with northwind_journals, check out her side": two creators. It stays on the list for a person to look at, off the print.
          const stranger = phr && !c.w.known && !c.w.partner_tag && !SELLING.test(text), collab = stranger && !c.w.echo && !OWNED.test(c.handle || "") && /\bcollab/i.test(text.slice(Math.max(0, e0.s - 8), e0.e));
          const friend = stranger && (isPerson(c.handle || c.name) || collab && /(?:^|[^\w])(?:her|his|she|he|each other)(?:['’]s)?\b/i.test(text.slice(e0.e, e0.e + 220)));
          const unsaid = collab && !/\bin\s+(?:collab|partnership)|^(?:partner|team|collaborat(?:e|ed|ing)\b)/i.test(e0.text);      // "a collab with northwind_journals", and nothing that tells a shop from a friend
          // "working with Odette", "collaborated with her": a first name after a collab verb is a person until something else says brand
          if (friend) push(c, "Potential partner", 2, "Low", "unverified", true, ev(c));
          else if (unsaid) push({ ...c, name: `${c.name} (?)` }, "Partner mention", 4, "Medium", "disclosed_partnership", true, ev(c));
          else if (phr && (c.w.known || c.w.handle || c.w.domain || c.w.hashtag || c.w.phrase_partner >= 65)) push(c, "Partner mention", 6, "Medium", "disclosed_partnership", !c.w.known && !c.w.handle && !c.w.hashtag && !c.w.domain, ev(c));
          else if (phr) push(c, "Potential partner", 2, "Low", "unverified", true, ev(c));
          else if (sure) push(c, "Potential partner", 2, "Low", "unverified", true, ev(c));
        }
        else if (kind === "production") push(c, "Commissioned work", sure ? 6 : 4, "Medium", "commercial_production", !sure, ev(c));
        else if (kind === "ambassador") push(c, "Paid - explicit", sure ? 6 : 4, "Medium", "ambassador", !sure, ev(c));
        else if (kind === "affiliate") push(sure ? c : { ...c, name: `${c.name} (?)` }, "Affiliate / code", sure ? 5 : 3, sure ? "Medium" : "Low", "affiliate", !sure, ev(c));
        else if (!c.w.known && !c.w.echo && isPerson(c.handle || c.name) && !/\b(?:gifted|hosted) by\b|#gifted/i.test(text)) push(c, "Potential partner", 2, "Low", "unverified", true, ev(c));      // "thank you ruth_tidewell for having me"
        else push(sure ? c : { ...c, name: `${c.name} (?)` }, kind === "hosted" ? "Hosted / invited" : "Gifted / PR", sure ? 4 : 2, sure ? "Medium" : "Low", "gifted", !sure, ev(c));
        // "in partnership with northwind x tidewater": whoever is joined to the brand inside the phrase shares the deal
        const last = out[out.length - 1]; const atPhrase = c.at.filter((a) => evs.some((e) => e.kind === kind && a.s >= e.s && a.s - e.e <= 3)).concat(c.obj || []);
        // "#ad learning Spanish over fries, duolingo x mcdonalds": two companies joined by an x in a paid post are both in it
        const joinedX = kind === "paid" && last ? c.at.filter((a) => /^\s*[x×]\s/i.test(text.slice(a.e, a.e + 4)) || /\s[x×]\s*$/i.test(text.slice(Math.max(0, a.s - 4), a.s))) : [];
        if (joinedX.length) { const other = list.map((x) => x.c).find((d) => d !== c && !used.has(d.stem) && ((d.w.handle || 0) >= 36 || d.w.known) && joinedX.some((a) => d.at.some((b) => /^\s*[x×]\s*$/i.test(text.slice(Math.min(a.e, b.e), Math.max(a.s, b.s)))))); if (other && (c.w.known || c.w.handle >= 48)) { used.add(other.stem); Object.assign(last, { brand: c.name, type: "Paid - explicit", score: 8, label: "High", review: false }); push(other, last.type, last.score, last.label, last.relationship, false, last.evidence); if (Math.min(...other.at.map((a) => a.s)) < Math.min(...c.at.map((a) => a.s))) out.push(out.splice(out.indexOf(last), 1)[0]); } }
        for (let front = sure && last ? atPhrase : [], n = 0; front.length && n < 3; n++) {
          const next = list.map((x) => x.c).find((d) => d !== c && !used.has(d.stem) && !d.retailer && ((d.w.handle || 0) >= 36 || d.w.known || d.w.domain) &&
            front.some((a) => d.at.some((b) => b.s >= a.e && b.s - a.e <= 8 && (/^\s*,?\s*(?:x|×|\+|&|and|,)\s*$/i.test(text.slice(a.e, b.s)) || (!!d.handle && (!!c.handle || !!c.w.known) && /^\s+$/.test(text.slice(a.e, b.s)))))));
          if (!next || out.length >= 4) break;
          used.add(next.stem); push(next, last.type, last.score, last.label, last.relationship, last.review, last.evidence); front = next.at;
        }
      } else if (kind === "paid" && list.filter((x) => x.c.w.known).length === 1 && list.find((x) => x.c.w.known)!.c.retailer) { const { c } = list.find((x) => x.c.w.known)!; used.add(c.stem); push({ ...c, name: `${c.name} (?)` }, "Paid - brand guessed (verify)", 5, "Medium", "confirmed_paid", true, ev(c)); }      // "favourites from etsy #ad": a shop is the only company named
      else if (kind === "paid") push({ name: "(unknown - check post)", stem: "unknown", handle: null, w: {} }, "Paid disclosure, brand unclear", 8, "High", "confirmed_paid", true, ev());
      else if (kind === "affiliate" || kind === "production") push({ name: "(unknown - check post)", stem: "unknown", handle: null, w: {} }, kind === "affiliate" ? "Affiliate / code, brand unclear" : "Commissioned work, brand unclear", 2, "Low", RELOF[kind], true, ev());
    } else if (!kind && !label.length) {
      // no disclosure at all, but the caption carries two or more of one brand's campaign tags: worth a look, never counted
      for (const c of pool) { const tags = toks.filter((k) => k.hash && norm(k.t).startsWith(c.stem)); if (c.w.hashtag && !c.w.known_word && new Set(tags.map((k) => norm(k.t)).filter((t) => t.length > c.stem.length + 2)).size >= 2) { push(c, "Campaign tags, no disclosure", 2, "Low", "unverified", true, snippet(tags[0].s, tags[tags.length - 1].e)); used.add(c.stem); break; } }
      const thank = pool.find((c) => c.w.thanked && (c.w.known || c.w.handle >= 48)); if (thank && !used.has(thank.stem)) { push(thank, "Potential partner", 2, "Low", "unverified", true, snippet(thank.at[0].s, thank.at[0].e)); used.add(thank.stem); }
    }
  }

  // other brands named in a commercial post: the retailer, a second product, a tagged friend
  if (out.some((o) => o.score >= 4 && o.brand[0] !== "(")) {
    for (const { c, sc } of rank(["paid", "partner", "affiliate", "gifted"])) { if (out.length >= 3) break; if (used.has(c.stem) || sc < 48 || !c.w.known) continue; used.add(c.stem); push(c, "Co-mention (another brand is the named partner)", 2, "Low", "organic_mention", false, snippet(c.at[0].s, c.at[0].e)); }
  }
  const names = new Set<string>();
  return out.filter((o) => { const k = norm(o.brand); if (k && names.has(k)) return false; names.add(k); return true; });      // one row per brand: the first is the strongest
}
