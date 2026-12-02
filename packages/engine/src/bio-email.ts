// Emails a creator typed into their Instagram bio (or a YouTube channel description).
// A scouting signal: a personal address (Gmail and the like) usually means they handle their
// own deals; an agency address or a "mgmt:" line means someone already represents them.
// Text only. The Email button on an Instagram profile is not in any API, so "no email here"
// never means "no email".

// gmail / personal: their own mailbox. own: a domain named after them. management: an agency
// address. other: some other company's domain, which on a creator's bio is very often a manager.
export type BioEmailKind = "gmail" | "personal" | "own" | "management" | "other";
export interface BioEmail { address: string; domain: string; kind: BioEmailKind }

const GMAIL = new Set(["gmail.com", "googlemail.com"]);
const PERSONAL = new Set([
  "yahoo.com", "yahoo.ca", "yahoo.co.uk", "ymail.com", "rocketmail.com", "hotmail.com", "hotmail.ca", "hotmail.co.uk", "outlook.com", "live.com", "live.ca", "msn.com",
  "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "mail.com", "hey.com", "duck.com", "fastmail.com",
  "yandex.com", "zoho.com", "tutanota.com", "tuta.io", "shaw.ca", "telus.net", "rogers.com", "bell.net", "sympatico.ca", "comcast.net", "att.net", "verizon.net", "sbcglobal.net",
]);
// Words people put before an @handle for another platform ("TikTok@jane.doe"): not an email.
const PLATFORM_WORDS = new Set(["tiktok", "tt", "yt", "youtube", "ig", "insta", "instagram", "snap", "snapchat", "sc", "twitter", "x", "fb", "facebook", "twitch", "threads", "pinterest", "linkedin", "depop", "vsco", "venmo", "cashapp", "paypal", "spotify", "soundcloud", "discord", "telegram", "kick", "lemon8", "bereal", "substack", "patreon", "onlyfans", "strava", "letterboxd"]);
const TLDS = new Set(["com", "net", "org", "co", "io", "me", "tv", "gg", "ai", "app", "dev", "xyz", "info", "biz", "us", "ca", "uk", "au", "nz", "de", "fr", "es", "it", "nl", "se", "no", "dk", "fi", "ie", "ch", "at", "be", "pt", "br", "mx", "in", "jp", "kr", "sg", "hk", "ph", "za", "ae", "eu", "studio", "media", "agency", "management", "group", "team", "digital", "email", "live", "life", "world", "online", "store", "shop", "art", "club", "blog", "creator", "social", "global", "inc", "ltd", "llc", "works", "pro", "fm", "la", "nyc", "cc", "so", "to", "is", "ly", "id", "tech", "design", "film", "photo", "photography", "video", "productions", "entertainment", "talent", "pr", "edu"]);
const MGMT_ADDRESS = /(^|[._\-+])(manager|agents?|represent(?:ation)?)([._\-+]|$)|mgmt|mgt\b|management|agency|talent(?!ed)/;
const PROVIDERS = "gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|hey";

/** Undo the common ways people dodge spam bots: "name [at] gmail [dot] com", "name @ gmail . com", "name@gmail". */
function tidy(text: string): string {
  let s = String(text || "").normalize("NFKC").replace(/[​-‍⁠﻿]/g, "");
  s = s.replace(/\s*[[({<]\s*at\s*[\])}>]\s*/gi, "@").replace(/\s*[[({<]\s*dot\s*[\])}>]\s*/gi, ".");
  // spelled out or spaced, only in front of a real mail provider (so "meet me at gmail hq" style prose is left alone)
  const prov = new RegExp(`([A-Za-z0-9._%+-]+)\\s+(?:at|@)\\s+(${PROVIDERS})\\s*(?:\\.|\\s+dot\\s+)\\s*(com|ca|me|net|co\\.uk)\\b`, "gi");
  s = s.replace(prov, "$1@$2.$3");
  const spaced = new RegExp(`([A-Za-z0-9._%+-]+)\\s*@\\s*(${PROVIDERS})\\s*\\.\\s*(com|ca|me|net|co\\.uk)\\b`, "gi");
  s = s.replace(spaced, "$1@$2.$3");
  // "jane@gmail" with the ending left off
  s = s.replace(/@(gmail|googlemail|yahoo|hotmail|outlook|icloud)(?![A-Za-z0-9.-])/gi, "@$1.com");
  return s;
}

/** "gmail.comDM" or "gmail.comfollow": text that ran into the address with no space. */
function trimDomain(domain: string): string {
  const known = domain.match(new RegExp(`^((?:${PROVIDERS})\\.(?:com|ca|me|net|co\\.uk))(?=[A-Za-z])`, "i"));
  if (known) return known[1];
  const i = domain.lastIndexOf(".");
  const tld = domain.slice(i + 1);
  const cut = tld.match(/^([a-z]{2,})(?=[A-Z])/);
  if (cut && TLDS.has(cut[1])) return domain.slice(0, i + 1) + cut[1];
  return domain;
}

const squash = (v: string | null | undefined) => String(v || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
/** The part of a domain a person chose: "janedoe" in mail.janedoe.co.uk. */
function domainLabel(domain: string): string {
  const parts = domain.split(".");
  const two = parts.length >= 3 && /^(co|com|org|net|ac)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2;
  return parts[parts.length - (two ? 3 : 2)] || "";
}
/** Is this domain named after the creator? "karenx.com" for @karenxcheng, "lawbymike.com" for Law By Mike. */
function isOwnDomain(domain: string, who?: { handle?: string | null; name?: string | null }): boolean {
  const label = squash(domainLabel(domain));
  if (label.length < 4) return false;
  for (const w of [squash(who?.handle), squash(who?.name)]) {
    if (w.length >= 4 && (w.includes(label) || label.includes(w))) return true;
  }
  return false;
}

/** Every email written in the text: lowercased, deduped, most useful first (Gmail, personal, own domain, other, management).
 *  Pass the creator's handle and name to tell their own domain from a company's. */
export function extractBioEmails(text: string, who?: { handle?: string | null; name?: string | null }): BioEmail[] {
  const s = tidy(text);
  const out = new Map<string, BioEmail>();
  const re = /(?<![A-Za-z0-9._%+-])([A-Za-z0-9][A-Za-z0-9._%+-]{0,63})@([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24})/g;
  for (const m of s.matchAll(re)) {
    const local = m[1].replace(/[.+-]+$/, "").toLowerCase();
    const domain = trimDomain(m[2]).toLowerCase();
    const tld = domain.slice(domain.lastIndexOf(".") + 1);
    if (!local || !TLDS.has(tld)) continue;
    const mailbox = GMAIL.has(domain) || PERSONAL.has(domain);
    if (PLATFORM_WORDS.has(local) && !mailbox) continue;   // "TikTok@jane.doe"
    const address = `${local}@${domain}`;
    if (out.has(address)) continue;
    const kind: BioEmailKind = GMAIL.has(domain) ? "gmail" : PERSONAL.has(domain) ? "personal"
      : MGMT_ADDRESS.test(local) || MGMT_ADDRESS.test(domain.slice(0, domain.lastIndexOf("."))) ? "management"
      : isOwnDomain(domain, who) ? "own" : "other";
    out.set(address, { address, domain, kind });
  }
  const rank: Record<BioEmailKind, number> = { gmail: 0, personal: 1, own: 2, other: 3, management: 4 };
  return [...out.values()].sort((a, b) => rank[a.kind] - rank[b.kind]).slice(0, 5);
}

/** Does the bio say someone manages them? ("mgmt: @agency", "Management - x", "repped by", "manager: …") */
export function bioMentionsManagement(text: string): boolean {
  const s = String(text || "").normalize("NFKC");
  return /\b(mgmt|mgt)\b/i.test(s)
    || /\bmanagement\s*[:\-–—|@•·]/i.test(s)
    || /\b(?:managed|repped|represented)\s+by\b/i.test(s)
    || /\b(?:manager|agent|booking agent)\s*[:\-–—|•·]\s*\S/i.test(s);
}

/** One call for the scouting badge: the emails in a bio and whether it names management. */
export function bioContact(text: string | null | undefined, who?: { handle?: string | null; name?: string | null }): { emails: BioEmail[]; managed: boolean } {
  const emails = extractBioEmails(text || "", who);
  return { emails, managed: bioMentionsManagement(text || "") || emails.some((e) => e.kind === "management") };
}
