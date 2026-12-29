// The revenue queue's rules. Pure functions: rows in, moves out. The worker recomputes them every hour.
//
// A "play" is one money move someone should make: what to do, for whom, by when, why, and the proof.
//   recover   money that's already ours to win or collect: an unanswered email, an unsigned yes, an owed number
//   renew     a brand that has paid before: usage about to end, a contract year ending, a good job gone quiet
//   expand    a brand or agency we already work with, and a second creator they'd plausibly book
//   acquire   a brand paying creators like ours right now that nobody here has spoken to
//   grow      the same buyer, a bigger agreement
//
// What these rules never do: guess a chance of closing, guess a budget, lower a price, or offer extra work.
// An amount always carries where it came from (signed, offered in writing, last paid, our own ask) or it's left out.
import { brandCore, brandSimilarity, crmKey, daysBetween, addDays, localDate, monthNear, domainOf, normEmail, emailsIn, money, shortName, stripAccents, unquote, matchCreator, type RosterLite, type Stage } from "./crm";

export type PlayKind = "recover" | "renew" | "expand" | "acquire" | "grow";
export const PLAY_KINDS: PlayKind[] = ["recover", "renew", "expand", "acquire", "grow"];
export type AmountBasis = "signed" | "offered" | "contract_price" | "last_paid" | "asked" | "none";
export type PlayFact = { text: string; date?: string | null; url?: string | null };
export type PlaySpec = {
  dedupe_key: string; kind: PlayKind; owner_id: string | null; roster_creator_id: string | null; project_id: string | null; thread_id: string | null;
  brand: string; title: string; why: string; due_on: string; amount: number | null; currency: string; amount_basis: AmountBasis;
  contact_name?: string | null; contact_email?: string | null; facts: PlayFact[]; gaps: string[];
};

export type PlayCreator = { id: string; name: string; manager_id: string | null; active: boolean };
export type PlayDeal = {
  id: string; roster_creator_id: string; owner_id: string | null; brand: string; stage: Stage; rate: number | null; currency: string;
  booked_at: string | null; booked_month: string | null; project_month: string | null; live_at: string | null; accepted_at: string | null; last_activity_at: string | null; created_at: string;
  thread_id?: string | null; contact_name?: string | null; contact_email?: string | null; offBooks?: boolean;
};
export type PlayThread = {
  thread_id: string; roster_creator_id: string | null; project_id: string | null; owner_id: string | null; brand: string | null; counterpart: string | null; subject: string | null;
  messages: number; last_inbound_at: string | null; last_outbound_at: string | null; url?: string | null;
  /** the question or request in their last email, when it has one (askIn) */
  ask?: string | null;
};
/** One dated thing an agreement says: how long they may use the work, who else the creator can't work with, when it ends, a price agreed up front. */
export type TermKind = "usage" | "exclusivity" | "contract" | "option";
export type Term = {
  id: string; roster_creator_id: string; brand: string; kind: TermKind; what: string; rivals: string[]; keywords: string[];
  starts_on: string | null; ends_on: string | null; /** in words, when it hangs on something that hasn't happened yet */ ends_note?: string | null; basis: "signed" | "draft" | "email"; source_name?: string | null; source_url?: string | null; price?: number | null; currency?: string | null; note?: string | null;
};

const first = (n: string) => n.split(/\s+/)[0];
const dstr = (iso: string, year = false) => new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
const mstr = (iso: string) => new Date(iso.slice(0, 7) + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const later = (a: string, b: string) => (a > b ? a : b);
/** Weekends, New Year's Day, Canada Day, Christmas and Boxing Day. */
const dayOff = (iso: string) => [0, 6].includes(new Date(iso + "T12:00:00Z").getUTCDay()) || ["01-01", "07-01", "12-25", "12-26"].includes(iso.slice(5));
/** The same day, or the next one people work: a due date on a Sunday helps no one. */
export function workday(iso: string): string { let d = iso.slice(0, 10); while (dayOff(d)) d = addDays(d, 1); return d; }
/** n working days after a day */
export function addWorkdays(iso: string, n: number): string { let d = iso.slice(0, 10); for (let i = 0; i < n; ) { d = addDays(d, 1); if (!dayOff(d)) i++; } return d; }

// ── what order things come in ─────────────────────────────────────────────
const BASIS_RANK: Record<AmountBasis, number> = { signed: 0, offered: 0, contract_price: 1, last_paid: 1, asked: 2, none: 3 };
/** 0 due by the end of the next working day, 1 within three days, 2 this week, 3 within three weeks, 4 later */
export function dueBucket(due: string | null | undefined, today: string): number {
  if (!due) return 4;
  const n = daysBetween(today, due);
  return due <= addWorkdays(today, 1) ? 0 : n <= 3 ? 1 : n <= 7 ? 2 : n <= 21 ? 3 : 4;
}
/** The order the list is worked in: what's due, then money already in writing, then size. Nothing here is a guess about odds. */
export function comparePlays<T extends { due_on: string | null; amount: number | null; currency?: string | null; amount_basis: AmountBasis }>(a: T, b: T, today: string, usdCad = 1.4): number {
  const usd = (x: T) => (x.amount || 0) / (x.currency === "CAD" ? usdCad : 1);
  return dueBucket(a.due_on, today) - dueBucket(b.due_on, today) || BASIS_RANK[a.amount_basis] - BASIS_RANK[b.amount_basis] || usd(b) - usd(a) || String(a.due_on || "9").localeCompare(String(b.due_on || "9"));
}

// ── exclusivity ───────────────────────────────────────────────────────────
const words = (s: unknown) => stripAccents(String(s ?? "")).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const termActive = (t: Pick<Term, "starts_on" | "ends_on">, today: string) => (!t.starts_on || t.starts_on <= today) && (!t.ends_on || t.ends_on >= today);
/** "Oakline" is Oakline Kids too. Whole words only, so "HomeLock" isn't Home Extension. */
const isRival = (rival: string, brand: string) => { const r = words(brandCore(rival)), b = words(brand); return r.length >= 3 && b.length >= 3 && (crmKey(r) === crmKey(b) || b.startsWith(r + " ") || r.startsWith(b + " ")); };
/**
 * The agreement that stops this creator working with this brand today, if there is one. A named rival matches by name.
 * A category matches when one of its words is in the brand's name or in what the index says the brand sells.
 * The brand the agreement is with is never blocked by it.
 */
export function blockedBy(terms: Term[], creatorId: string, brand: string, today: string, sells?: string | null): Term | null {
  const hay = ` ${words(brand)} ${words(sells)} `;
  for (const t of terms) {
    if (t.kind !== "exclusivity" || t.roster_creator_id !== creatorId || !termActive(t, today)) continue;
    if (brandSimilarity(t.brand, brand) >= 0.7) continue;
    if (t.rivals.some((r) => isRival(r, brand))) return t;
    if (t.keywords.some((k) => words(k).length >= 3 && hay.includes(` ${words(k)} `))) return t;
  }
  return null;
}

// ── the tracker's do-not-pitch tabs ───────────────────────────────────────
export type TrackerLite = { tab: string; /** as it's written on the log */ brand?: string | null; brand_key: string; domain: string | null; date_sent: string | null; sent_by: string | null; creator: string | null; contact_email: string | null; status: string | null; notes?: string | null; /** the latest of the first email and its follow-ups */ last_touch?: string | null; /** the creators the cell names, matched to the roster (trackerCreators) */ creator_ids?: string[] };
/** The roster creators a tracker cell names: "Ana, Ben" or "@ana + @ben" is two people. */
export function trackerCreators(cell: unknown, roster: RosterLite[]): string[] {
  const parts = String(cell ?? "").split(/\s*(?:[,;/&+]|\band\b)\s*/i).map((x) => x.replace(/^@/, "").trim()).filter(Boolean);
  return [...new Set(parts.map((x) => matchCreator(x, roster)?.id).filter(Boolean) as string[])];
}
/**
 * What a row on the exclusion tabs says. The two tabs are laid out differently: on one the verdict sits a column over and
 * the status column holds the day the brand last replied; on the other the verdict is in the creator column and the
 * sender column is the brand's domain. "exclude" means they've answered before (or said no), so no cold pitch;
 * "fair" means they never answered and can be tried again through someone else.
 */
export function exclusion(r: Pick<TrackerLite, "tab" | "domain" | "status" | "sent_by" | "creator" | "notes">): { verdict: "exclude" | "fair"; domain: string | null; replied: string | null } | null {
  if (r.tab !== "exclude") return null;
  const cells = [r.status, r.sent_by, r.creator].map((c) => String(c || "").trim());
  const verdict = cells.some((c) => /^fair\s*game/i.test(c)) ? "fair" as const : "exclude" as const;
  const when = cells.concat(String(r.notes || "")).map((c) => c.match(/^(?:last replied )?([A-Z][a-z]{2} [A-Z][a-z]{2} \d{2} \d{4}) \d{2}:|(\d{4}-\d{2}-\d{2})/)).find(Boolean);
  const t = when ? Date.parse(when[2] ? when[2] + "T12:00:00Z" : when[1] + " 12:00:00 UTC") : NaN;
  const dom = r.domain || cells.find((c) => /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(c)) || null;
  return { verdict, domain: dom ? dom.toLowerCase().replace(/^www\./, "") : null, replied: Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null };
}

/**
 * An exclusion tab, read by its own headings (they sit below a title, a note and a banner, and repeat above each section).
 * Every row comes back in one shape: the brand, its domain, EXCLUDE or FAIR GAME, who was pitched, and the day they last replied.
 */
export function parseExclusions(values: string[][]): { brand: string; domain: string | null; status: "EXCLUDE" | "FAIR GAME"; creator: string | null; contact_email: string | null; replied: string | null }[] {
  const out: ReturnType<typeof parseExclusions> = []; let at: Record<string, number> | null = null;
  for (const row of values) {
    const cells = row.map((c) => String(c ?? "").trim()); const low = cells.map((c) => c.toLowerCase());
    if (low.includes("status") && (low.includes("company") || low.includes("brand"))) { const f = (re: RegExp) => low.findIndex((c) => re.test(c)); at = { brand: f(/^(company|brand)$/), domain: f(/^domain$/), status: f(/^status$/), creator: f(/^creator/), reply: f(/^last reply/), email: f(/^(reply|contact) email/) }; continue; }
    if (!at) continue;
    const get = (k: string) => (at![k] >= 0 ? cells[at![k]] || "" : ""); const brand = get("brand"), s = get("status");
    if (!brand || brand.length > 80 || !/^(exclude|fair\s*game)$/i.test(s)) continue;
    const t = Date.parse(get("reply").replace(/\s*GMT.*$/, "") + " UTC"); const dom = get("domain").toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, "").replace(/\/.*$/, "");
    out.push({ brand, domain: /^[a-z0-9.-]+\.[a-z]{2,}$/.test(dom) ? dom : null, status: /^ex/i.test(s) ? "EXCLUDE" : "FAIR GAME", creator: get("creator") || null, contact_email: get("email") || null, replied: Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null });
  }
  return out;
}

// ── before you write ──────────────────────────────────────────────────────
export type CheckLevel = "stop" | "look" | "clear";
export type CheckLine = { level: "stop" | "look"; code: string; text: string; url?: string | null };
export type CheckInput = {
  today: string;
  creator: { id: string; name: string; active: boolean; left_on?: string | null; avoid?: string[] | null } | null;
  brand: string; email?: string | null; sells?: string | null;
  /** the brand's own site, and any domain that has written to us as this brand */
  brandDomains?: string[];
  terms: Term[];
  threads: (PlayThread & { ownerName?: string | null; creatorName?: string | null })[];
  tracker: TrackerLite[];
  drafts: { to_email: string | null; brand: string | null; roster_creator_id: string | null; written_at: string; send_at?: string | null; who?: string | null; url?: string | null }[];
  addresses: { email: string; state: string; note?: string | null; seen_at?: string | null; url?: string | null }[];
  teamDomains?: string[];
  /** the team's time zone, so an email sent last night isn't counted as today's */
  tz?: string;
};
const GENERIC = /^(info|hello|hi|contact|support|help|care|service|customerservice|customercare|media|community|admin|office|sales|general|enquiries|inquiries|team)@/i;
const DEAD = /^(no-?reply|do-?not-?reply|noreply|mailer-daemon|postmaster|bounce)/i;
const FREE = new Set(["gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "qq.com", "163.com", "naver.com"]);
const trackerKey = (s: string) => String(s || "").toLowerCase().replace(/\b(the|inc|llc|ltd|co|corp|company)\b/g, "").replace(/[^a-z0-9]/g, "");
const sameCreator = (r: Pick<TrackerLite, "creator" | "creator_ids">, who: { id: string; name: string }) => {
  if (r.creator_ids) return r.creator_ids.includes(who.id);
  const f = crmKey(first(who.name)); return String(r.creator || "").split(/[,;/&+]|\band\b/i).map((x) => crmKey(x.replace(/@/g, ""))).some((c) => !!c && (c === crmKey(who.name) || c === f || (f.length >= 4 && c.startsWith(f))));
};

/**
 * Everything worth knowing before a new email goes to a brand. "stop" means don't send it as it stands;
 * "look" means a person should read the line first. Nothing found is "clear". It never decides for anyone:
 * it says what's on file, with the link.
 */
export function outreachCheck(i: CheckInput): { level: CheckLevel; lines: CheckLine[] } {
  const out: CheckLine[] = []; const add = (level: "stop" | "look", code: string, text: string, url?: string | null) => out.push({ level, code, text, ...(url ? { url } : {}) });
  const email = String(i.email || "").trim().toLowerCase(); const dom = domainOf(email); const key = trackerKey(i.brand); const who = i.creator ? shortName(i.creator.name) : "";
  const isBrand = (b: unknown) => !!b && brandSimilarity(b, i.brand) >= 0.75;

  // the creator
  if (i.creator && !i.creator.active) add("stop", "left_creator", `${i.creator.name} has left Rootfor${i.creator.left_on ? ` (${dstr(i.creator.left_on)})` : ""}.`);
  if (i.creator?.avoid?.some((a) => brandSimilarity(a, i.brand) >= 0.8)) add("stop", "avoid", `${i.brand} is on ${who}'s do-not-pitch list.`);
  const block = i.creator ? blockedBy(i.terms, i.creator.id, i.brand, i.today, i.sells) : null;
  if (block) add(block.basis === "signed" ? "stop" : "look", "exclusive", `${who} is closed to ${block.what.replace(/^./, (c) => c.toLowerCase())}${block.ends_on ? ` until ${dstr(block.ends_on, block.ends_on.slice(0, 4) !== i.today.slice(0, 4))}` : ""} (${block.brand} ${block.basis === "signed" ? "agreement" : block.basis === "draft" ? "draft agreement" : "emails"}).`, block.source_url);

  // the address
  if (i.email != null && i.email !== "") {
    if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) add("stop", "bad_address", "That isn't a complete email address.");
    else if ((i.teamDomains || []).includes(dom)) add("stop", "own_address", "That's one of our own addresses, not the brand's.");
    else if (DEAD.test(email)) add("stop", "no_reply", "Nobody reads a no-reply address.");
    else {
      const known = i.addresses.find((a) => normEmail(a.email) === normEmail(email));
      if (known?.state === "bounced") add("stop", "bounced", `Mail to this address bounced${known.seen_at ? ` on ${dstr(known.seen_at)}` : ""}.`, known.url);
      else if (known?.state === "left") add("stop", "gone", `${known.note || "This person has left the company"}${known.seen_at ? ` (${dstr(known.seen_at)})` : ""}.`, known.url);
      else if (known?.state === "away") add("look", "away", `${known.note || "Out of office"}${known.seen_at ? ` (${dstr(known.seen_at)})` : ""}.`, known.url);
      if (GENERIC.test(email)) add("look", "generic", "That's a shared inbox. A named person answers more often.");
      const doms = (i.brandDomains || []).map((d) => d.replace(/^www\./, "").toLowerCase()).filter(Boolean);
      if (doms.length && !FREE.has(dom) && !doms.some((d) => dom === d || dom.endsWith("." + d) || d.endsWith("." + dom))) add("look", "other_domain", `${dom} isn't a domain we know for ${i.brand}. Fine for an agency, worth a second look otherwise.`);
      if (FREE.has(dom)) add("look", "free_mail", "That's a personal email account.");
    }
  }

  // who here is already talking to them
  const theirs = i.threads.filter((t) => isBrand(t.brand) || (!!dom && !FREE.has(dom) && !!t.counterpart && domainOf("x@" + t.counterpart) === dom));
  const stamp = (t: PlayThread) => [t.last_inbound_at, t.last_outbound_at].filter(Boolean).sort().pop() as string | undefined;
  const recent = theirs.map((t) => ({ t, at: stamp(t) })).filter((x) => x.at && daysBetween(x.at.slice(0, 10), i.today) <= 45).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const real = recent.filter((x) => x.t.last_inbound_at);                 // they've written back at least once: it's a conversation, not a pitch
  const own = i.creator ? real.find((x) => x.t.roster_creator_id === i.creator!.id) : undefined;
  if (own) add("stop", "live_talk", `Already talking about ${who}: last email ${dstr(own.at!)}${own.t.ownerName ? `, ${own.t.ownerName}'s thread` : ""}. Reply there instead.`, own.t.url);
  const other = real.find((x) => !i.creator || x.t.roster_creator_id !== i.creator.id);
  if (other) add("look", "other_talk", `${other.t.ownerName || "Someone here"} is talking to them${other.t.creatorName ? ` about ${shortName(other.t.creatorName)}` : ""}: last email ${dstr(other.at!)}.`, other.t.url);

  // what's already gone out
  const rows = i.tracker.filter((r) => (key && r.brand_key === key) || (!!dom && !FREE.has(dom) && r.domain === dom));
  const no = i.tracker.map((r) => ({ r, x: exclusion(r) })).filter(({ r, x }) => x?.verdict === "exclude" && ((key && r.brand_key === key) || (!!dom && !FREE.has(dom) && x.domain === dom)))
    .sort((a, b) => String(b.x!.replied || "").localeCompare(String(a.x!.replied || "")))[0];
  // the list is mostly brands that have answered us before, so a live conversation already says it better
  if (no && !own && !other) add("stop", "do_not_pitch", `On the do-not-pitch list${no.x!.replied ? `: they last replied ${dstr(no.x!.replied, no.x!.replied.slice(0, 4) !== i.today.slice(0, 4))}` : ""}. Write in the old thread, not a new pitch.`);
  // pitches in the inbox nobody has answered count too: the log often gets them a day later, if at all
  const mailed = theirs.filter((t) => !t.last_inbound_at && t.last_outbound_at).map((t) => ({ tab: "outreach", brand_key: key, domain: null, date_sent: i.tz ? localDate(new Date(t.last_outbound_at!), i.tz) : t.last_outbound_at!.slice(0, 10), sent_by: t.ownerName || null, creator: t.creatorName || null, creator_ids: t.roster_creator_id ? [t.roster_creator_id] : [], contact_email: null, status: null, url: t.url }));
  const sent: (TrackerLite & { date_sent: string; url?: string | null })[] = [...rows.filter((r) => r.tab === "outreach" && r.date_sent).map((r) => ({ ...r, date_sent: later(r.date_sent!, r.last_touch || "") })), ...mailed].sort((a, b) => b.date_sent.localeCompare(a.date_sent));
  const same = email ? sent.find((r) => normEmail(r.contact_email) === normEmail(email)) : undefined;
  const todays = sent.find((r) => r.date_sent === i.today);
  const mine = i.creator ? sent.find((r) => sameCreator(r, i.creator!)) : undefined;
  const age = (r: { date_sent: string }) => daysBetween(r.date_sent, i.today);
  const by = (r: { sent_by: string | null; creator: string | null }) => `${r.sent_by || "Someone"}${r.creator ? ` for ${r.creator.replace(/^@/, "")}` : ""}`;
  if (todays) add("stop", "today", `${by(todays)} already wrote to this company today. One email per company per day.`, todays.url);
  else if (same && age(same) <= 90) add("stop", "same_person", `${by(same)} wrote to this person on ${dstr(same.date_sent!)}.`);
  else if (mine && age(mine) <= 90 && !own) add("stop", "pitched", `${who} was pitched to them on ${dstr(mine.date_sent!)} by ${mine.sent_by || "someone here"}.`, mine.url);
  else if (sent[0] && age(sent[0]) <= 90 && !own && !other) add("look", "pitched_other", `${by(sent[0])} wrote to them on ${dstr(sent[0].date_sent!)}. Use a different person there.`, sent[0].url);

  // what's sitting in drafts
  const ds = i.drafts.filter((d) => (email && normEmail(d.to_email) === normEmail(email)) || (isBrand(d.brand) && (!i.creator || !d.roster_creator_id || d.roster_creator_id === i.creator.id)));
  const queued = ds.filter((d) => d.send_at).sort((a, b) => String(a.send_at).localeCompare(String(b.send_at)))[0];
  if (queued) add("stop", "scheduled", `An email to them is already scheduled for ${dstr(queued.send_at!)}${queued.who ? ` from ${queued.who}` : ""}.`, queued.url);
  else if (ds.length) { const d = ds.sort((a, b) => b.written_at.localeCompare(a.written_at))[0]; add("look", "draft", `${plural(ds.length, "draft")} to them already ${ds.length === 1 ? "exists" : "exist"}, newest ${dstr(d.written_at)}${d.who ? ` (${d.who})` : ""}.`, d.url); }

  const level: CheckLevel = out.some((l) => l.level === "stop") ? "stop" : out.length ? "look" : "clear";
  return { level, lines: out.sort((a, b) => (a.level === b.level ? 0 : a.level === "stop" ? -1 : 1)) };
}

// ── drafts that shouldn't go out as they are ──────────────────────────────
export type DraftRow = {
  id: string; thread_id: string | null; to: string[]; subject: string; body: string; written_at: string; send_at: string | null;
  roster_creator_id: string | null; brand: string | null;
};
export type DraftFlag = { code: string; text: string };
/** Why a saved draft needs a look before anyone presses send. Empty when it's fine. */
export function draftFlags(d: DraftRow, i: { today: string; formers: { name: string; handle: string | null }[]; threads: PlayThread[]; addresses: CheckInput["addresses"]; twins: number; teamDomains: string[]; terms: Term[]; creatorName?: string | null }): DraftFlag[] {
  const out: DraftFlag[] = []; const text = `${d.subject}\n${d.body}`; const low = text.toLowerCase();
  // a creator who's left, by handle or full name (a first name alone is somebody else half the time)
  const gone = i.formers.find((f) => (f.handle && low.includes("@" + f.handle.replace(/^@/, "").toLowerCase())) || (f.name.trim().includes(" ") && low.includes(f.name.toLowerCase())));
  if (gone && (!d.to.length || d.to.some((e) => !i.teamDomains.includes(domainOf(e))))) out.push({ code: "left_creator", text: `Names ${shortName(gone.name)}, who has left` });
  if (/\[(name|first ?name|brand|creator|company|contact|insert[^\]]*|xx+|date|link)\]|\{\{[^}]{1,40}\}\}|<(name|brand|first ?name)>/i.test(text)) out.push({ code: "blanks", text: "Still has blanks in it" });
  if (!d.to.length && d.subject.trim()) out.push({ code: "no_recipient", text: "Nobody in the To line" });      // with no subject either, it's a window somebody closed
  const dead = d.to.map((e) => i.addresses.find((a) => normEmail(a.email) === normEmail(e) && ["bounced", "left"].includes(a.state))).find(Boolean);
  if (dead) out.push({ code: "dead_address", text: dead.state === "bounced" ? "That address bounced" : "That person has left" });
  if (d.to.length && d.to.every((e) => i.teamDomains.includes(domainOf(e))) && /(partnership|campaign|collab|x @|@\w+ x )/i.test(d.subject)) out.push({ code: "own_address", text: "Addressed to one of us, not the brand" });
  const t = d.thread_id ? i.threads.find((x) => x.thread_id === d.thread_id) : undefined;
  if (t?.last_inbound_at && t.last_inbound_at > d.written_at) out.push({ code: "outdated", text: `They wrote again on ${dstr(t.last_inbound_at)}` });
  else if (t?.last_outbound_at && t.last_outbound_at > d.written_at) out.push({ code: "answered", text: `Someone answered on ${dstr(t.last_outbound_at)}` });
  const block = d.roster_creator_id && d.brand ? blockedBy(i.terms, d.roster_creator_id, d.brand, i.today) : null;
  if (block) out.push({ code: "exclusive", text: `${i.creatorName ? shortName(i.creatorName) : "The creator"} is closed to ${block.what.replace(/^./, (c) => c.toLowerCase())}${block.ends_on ? ` until ${dstr(block.ends_on)}` : ""}` });
  if (i.twins > 1) out.push({ code: "twin", text: `${i.twins} drafts to the same person` });
  const age = daysBetween(d.written_at.slice(0, 10), i.today);
  if (!out.length && age > 45) out.push({ code: "old", text: `Written ${plural(Math.round(age / 7), "week")} ago` });
  return out;
}

// ── recover: they wrote, we didn't ────────────────────────────────────────
const CLOSER = /^for all (packages|deliveries|shipments|shipping|press|general)\b|let (me|us) know if (you|there|anything)|(any|further|other) questions|happy to (help|answer)|feel free to|have a (great|good|lovely|wonderful|nice)|hope (you|all|this)|how are you|unsubscribe|wrong person|received this (e-?mail|message) in error|confidential/i;
const ASKS = /\b(could|can|would|will) (you|she|he|they|we)\b|\blet (me|us) know\b|\bplease (confirm|send|share|sign|review|advise|provide|complete|fill|resend|forward|update|submit)\b|\b(do|does|did) (you|she|he|they)\b|\b(are|is) (you|she|he|they) (able|available|open|interested|free|ok|okay|comfortable)\b|\b(still )?(waiting|awaiting) (on|for|your)\b|\bany (update|news|thoughts)\b|\b(following up|circling back|checking in) (on|to see|about|here)\b|\b(we|i)('d| would)? (still )?need\b/i;
/** Everything above "Best," or "--". What follows is an address block, and those ask things of everybody. */
const beforeSignOff = (t: string) => { const lines = t.split("\n"); const end = lines.findIndex((l, i) => i > 0 && (/^\s*--\s*$/.test(l) || /^\s*(all the best|best|best regards|kind regards|warm regards|warmest|warmly|regards|many thanks|thanks|thanks so much|thanks again|thank you|cheers|sincerely|talk soon|speak soon|xo+|xx+)\s*[,.!]?\s*$/i.test(l))); return end > 0 ? lines.slice(0, end).join("\n") : t; };
/** The question or request in an email, as they wrote it, or null when it's a thank-you, a sign-off or an automatic reply. */
export function askIn(text: unknown): string | null {
  const fresh = unquote(text).fresh.replace(/https?:\/\/\S+/g, "").replace(/\r/g, "");
  if (/^\s*(automatic reply|auto-?reply|out of office)/i.test(fresh) || /\b(currently |am )?(out of (the )?office|on (annual|parental|maternity|paternity) leave)\b/i.test(fresh.slice(0, 400))) return null;
  const parts = beforeSignOff(fresh).replace(/([^\n]{45,})\n(?=[a-z(])/g, "$1 ").split(/(?<=[?!.])\s+|\n+/).map((x) => x.replace(/^[\s>*•\-–]+/, "").replace(/\s+/g, " ").trim()).filter((x) => x.length >= 12);
  const hit = parts.find((x) => x.includes("?") && !CLOSER.test(x)) || parts.find((x) => ASKS.test(x) && !CLOSER.test(x));
  return hit ? (hit.length > 170 ? hit.slice(0, 167).replace(/\s+\S*$/, "") + "..." : hit) : null;
}
/** "Please send it by January 20th": a date to hit, not a question that's waiting. Only when that day is still over a week off. */
const dueLater = (ask: string, today: string) => {
  const m = ask.includes("?") ? null : ask.match(/\bby (?:the )?(?:end of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?\b/i); if (!m) return false;
  const day = monthNear(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[1].toLowerCase()) + 1, today, 0); return daysBetween(today, `${day.slice(0, 8)}${m[2].padStart(2, "0")}`) > 7;
};
/**
 * Conversations where the brand asked us something last and it's still our turn. Cold pitches to us aren't conversations:
 * we have to have written at least once, or there's a deal on it. No question in their email, no line on the list.
 * Only one mailbox is read, so a teammate's conversation counts once we've seen them answer in it: without that, the
 * silence is ours, not theirs.
 */
export function replyPlays(i: { threads: PlayThread[]; deals: PlayDeal[]; creators: PlayCreator[]; ownerFallback: string; mailbox?: { id: string; name: string } }, today: string): PlaySpec[] {
  const c = new Map(i.creators.map((x) => [x.id, x])); const deal = new Map(i.deals.map((d) => [d.id, d])); const out: PlaySpec[] = [];
  for (const t of i.threads) {
    if (!t.last_inbound_at || !t.roster_creator_id) continue;
    const who = c.get(t.roster_creator_id); if (!who?.active) continue;
    if (t.last_outbound_at && t.last_outbound_at >= t.last_inbound_at) continue;
    const d = t.project_id ? deal.get(t.project_id) : undefined;
    const owner = t.owner_id || d?.owner_id || who.manager_id || i.ownerFallback, theirs = !!i.mailbox && owner !== i.mailbox.id;
    if (!t.last_outbound_at && (!d || theirs)) continue;
    if (d && (d.offBooks || ["paid", "paid_out", "lost"].includes(d.stage))) continue;
    const brand = d ? brandCore(d.brand) : t.brand ? brandCore(t.brand) : ""; if (!brand) continue;
    const waited = daysBetween(t.last_inbound_at.slice(0, 10), today); if (waited < 1 || waited > 21 || !t.ask || dueLater(t.ask, today)) continue;
    const open = d && ["negotiating", "booked", "production"].includes(d.stage) ? d : undefined;
    out.push({
      dedupe_key: `reply:${t.thread_id}`, kind: "recover", owner_id: owner, roster_creator_id: who.id, project_id: d?.id || null, thread_id: t.thread_id, brand,
      title: `Answer ${brand} about ${shortName(who.name)}`, why: `Waiting since ${dstr(t.last_inbound_at)}: "${t.ask}"`, due_on: today,
      amount: open?.rate ?? null, currency: open?.currency || "USD", amount_basis: open?.rate ? (open.booked_at ? "signed" : open.accepted_at ? "offered" : "asked") : "none",
      facts: [{ text: `Their email: ${(t.subject || "no subject").replace(/^((re|fwd?)\s*:\s*)+/i, "").slice(0, 90)}`, date: t.last_inbound_at.slice(0, 10), url: t.url || null }], gaps: theirs ? [`Whether it's been answered: only replies that copy ${i.mailbox!.name} show up here`] : [],
    });
  }
  return out;
}

// ── renew ─────────────────────────────────────────────────────────────────
const doneAt = (d: PlayDeal): string | null => { const v = d.live_at || d.booked_at || (d.booked_month ? d.booked_month.slice(0, 7) + "-15" : null) || (d.project_month ? d.project_month.slice(0, 7) + "-15" : null); return v ? v.slice(0, 10) : null; };
const paidFor = (d: PlayDeal) => !d.offBooks && ["live", "invoiced", "paid", "paid_out"].includes(d.stage);
const isOpen = (d: PlayDeal) => !d.offBooks && ["negotiating", "booked", "production"].includes(d.stage);
/** Moves somebody already has in hand. They're left out before the caps, so they don't use up a place. */
type Skip = (s: Pick<PlaySpec, "kind" | "brand" | "roster_creator_id" | "dedupe_key"> & { project_id?: string | null }) => boolean;
/** Lines already on the list keep their place under the caps, so a new find never pushes out one somebody is working. */
const held = (open: Set<string> | undefined, s: PlaySpec) => (open?.has(s.dedupe_key) ? 1 : 0);
/** "Oakline Wave #2" is Oakline again. */
const plain = (b: string) => brandCore(b).replace(/\s+(wave|phase|round|part|batch|video|post)\s*#?\s*\d+$/i, "").trim() || brandCore(b);
/** More weeks of ads on a video they already have isn't another job. */
const addOn = (d: PlayDeal) => /\b(usage|extension|whitelist\w*|boost\w*|add-?on)\b/i.test(d.brand);
const pairKey = (creatorId: string | null, brand: string) => `${creatorId}|${crmKey(plain(brand))}`;
/** The last time anyone here and this brand emailed, whoever it was about. */
function lastTouch(threads: PlayThread[], brand: string): string | null {
  let at: string | null = null;
  for (const t of threads) if (t.brand && brandSimilarity(t.brand, brand) >= 0.75) for (const x of [t.last_inbound_at, t.last_outbound_at]) if (x && (!at || x > at)) at = x;
  return at;
}

/** Usage windows and contract years that are about to end (or just did). */
export function termPlays(i: { terms: Term[]; creators: PlayCreator[]; deals: PlayDeal[]; ownerFallback: string }, today: string): PlaySpec[] {
  const c = new Map(i.creators.map((x) => [x.id, x])); const out: PlaySpec[] = [];
  const ownerOf = (t: Term) => { const d = i.deals.filter((x) => x.roster_creator_id === t.roster_creator_id && !x.offBooks && brandSimilarity(x.brand, t.brand) >= 0.75).sort((a, b) => String(doneAt(b) || "").localeCompare(String(doneAt(a) || "")))[0]; return d?.owner_id || c.get(t.roster_creator_id)?.manager_id || i.ownerFallback; };
  // one brand can have several windows closing around the same time: that's one conversation, not three
  const group = new Map<string, Term[]>();
  for (const t of i.terms) {
    if (!c.get(t.roster_creator_id)?.active || !t.ends_on || t.basis === "draft") continue;
    const left = daysBetween(today, t.ends_on);
    if (t.kind === "usage" ? left >= -30 && left <= 35 : t.kind === "contract" ? left >= 0 && left <= 110 : false) { const k = `${t.kind}|${pairKey(t.roster_creator_id, t.brand)}`; group.set(k, [...(group.get(k) || []), t]); }
  }
  for (const [k, list] of group) {
    list.sort((a, b) => a.ends_on!.localeCompare(b.ends_on!)); const t = list[0], who = c.get(t.roster_creator_id)!, name = shortName(who.name); const over = t.ends_on! < today;
    // a price they've already agreed to for more time, if the contract has one
    const opt = i.terms.filter((x) => x.kind === "option" && x.roster_creator_id === t.roster_creator_id && brandSimilarity(x.brand, t.brand) >= 0.75 && x.price != null && /\b(ads?|boost\w*|usage|use|licen[cs]e|days?|months?)\b/i.test(x.what)).sort((a, b) => a.price! - b.price!)[0];
    const facts: PlayFact[] = list.map((x) => ({ text: `${x.what}: ${x.ends_on! < today ? "ended" : "ends"} ${dstr(x.ends_on!, true)}`, date: x.ends_on, url: x.source_url || null }));
    if (opt) facts.push({ text: `${opt.what}${opt.price != null ? `: ${money(opt.price, opt.currency || "USD")}` : ""}`, url: opt.source_url || null });
    out.push(t.kind === "usage"
      ? { dedupe_key: `usage:${k.split("|").slice(1).join("|")}:${t.ends_on}`, kind: "renew", owner_id: ownerOf(t), roster_creator_id: who.id, project_id: null, thread_id: null, brand: t.brand, title: over ? `Ask ${t.brand} if ${name}'s ads are still running` : `Offer ${t.brand} more time with ${name}'s video`,
          why: over ? `Their paid use ended ${dstr(t.ends_on!)}. If the ads are still up, they need an extension.` : `Their paid use ends ${dstr(t.ends_on!)}${list.length > 1 ? `, with ${plural(list.length - 1, "more window")} to follow` : ""}. More time needs no filming.`,
          due_on: workday(over ? today : later(today, addDays(t.ends_on!, -12))), amount: opt?.price ?? null, currency: opt?.currency || "USD", amount_basis: opt?.price != null ? "contract_price" : "none", facts, gaps: [] }
      : { dedupe_key: `contract:${k.split("|").slice(1).join("|")}:${t.ends_on}`, kind: "renew", owner_id: ownerOf(t), roster_creator_id: who.id, project_id: null, thread_id: null, brand: t.brand, title: `Open the next year with ${t.brand} for ${name}`,
          why: `The agreement ends ${dstr(t.ends_on!, true)}. Start while the work is still going.`, due_on: workday(later(today, addDays(t.ends_on!, -75))), amount: t.price ?? null, currency: t.currency || "USD", amount_basis: t.price != null ? "last_paid" : "none", facts, gaps: [] });
  }
  return out;
}

/** How a brand's year looks across every creator in the index: paid posts in the next 90 days' stretch of last year, and in all of last year. */
export type Season = { brand: string; next90: number; year: number };
/**
 * Brands that paid, finished the job, and have gone quiet. One per brand. The ones that booked at this time last year,
 * or that do most of their booking in the months ahead, come first: that's when the next budget opens.
 */
export function comebackPlays(i: { deals: PlayDeal[]; threads: PlayThread[]; creators: PlayCreator[]; ownerFallback: string; tracker?: TrackerLite[]; /** the first day the inbox was read from */ mailSince?: string | null; skipBrands?: string[]; perOwner?: number; minRate?: number; seasons?: Season[]; open?: Set<string>; skip?: Skip }, today: string): PlaySpec[] {
  const c = new Map(i.creators.map((x) => [x.id, x])); const cap = i.perOwner ?? 6, min = i.minRate ?? 1500;
  const byPair = new Map<string, PlayDeal[]>();
  for (const d of i.deals) if (paidFor(d) && c.get(d.roster_creator_id)?.active) { const k = pairKey(d.roster_creator_id, d.brand); byPair.set(k, [...(byPair.get(k) || []), d]); }
  // a negotiation nobody has touched in two months isn't one
  const openBrand = (b: string) => i.deals.some((d) => isOpen(d) && (d.stage !== "negotiating" || daysBetween((d.last_activity_at || d.created_at).slice(0, 10), today) <= 60) && brandSimilarity(d.brand, b) >= 0.75);
  type Cand = { d: PlayDeal; list: PlayDeal[]; at: string; cycle: boolean; spec: PlaySpec };
  const cands: Cand[] = [];
  for (const list of byPair.values()) {
    list.sort((a, b) => String(doneAt(b) || "").localeCompare(String(doneAt(a) || ""))); const d = list[0]; const at = doneAt(d); if (!at) continue;
    const since = daysBetween(at, today); if (since < 75 || since > 420) continue;
    const best = Math.max(...list.map((x) => x.rate || 0)); if (best < min) continue;
    const brand = plain(d.brand); if (openBrand(brand) || (i.skipBrands || []).some((s) => brandSimilarity(s, brand) >= 0.8)) continue;
    const touch = later(lastTouch(i.threads, brand) || "", (i.tracker || []).filter((r) => r.tab === "outreach" && r.date_sent && r.brand_key === trackerKey(brand)).reduce((x, r) => later(x, later(r.date_sent!, r.last_touch || "")), "")) || null;      // our mailbox, or anyone's line on the outreach log
    if (touch && daysBetween(touch.slice(0, 10), today) < 45) continue;
    // booked in the same stretch of last year: between six weeks ahead of the anniversary and two weeks past it
    const ann = list.map((x) => doneAt(x)).filter(Boolean).find((x) => { const n = daysBetween(today, addDays(x!, 365)); return n >= -14 && n <= 75; });
    const sea = (i.seasons || []).find((x) => brandSimilarity(x.brand, brand) >= 0.8); const busy = !!sea && sea.next90 >= 3 && sea.next90 / Math.max(1, sea.year) >= 0.35;
    const who = c.get(d.roster_creator_id)!, name = shortName(who.name), total = list.filter((x) => x.currency === d.currency).reduce((s, x) => s + (x.rate || 0), 0);
    const jobs = list.filter((x) => !addOn(x)), job = jobs[0] || d;
    const seen = touch ? ` Last email on record ${dstr(touch, touch.slice(0, 4) !== today.slice(0, 4))}.` : i.mailSince ? ` No emails on record since at least ${dstr(i.mailSince, i.mailSince.slice(0, 4) !== today.slice(0, 4))}.` : "";
    cands.push({ d, list, at, cycle: !!ann || busy, spec: {
      dedupe_key: `comeback:${pairKey(who.id, d.brand)}`, kind: "renew", owner_id: d.owner_id || who.manager_id || i.ownerFallback, roster_creator_id: who.id, project_id: d.id, thread_id: d.thread_id || null, brand,
      title: `Go back to ${brand} about ${name}`,
      why: ann ? `They booked ${name} in ${mstr(ann)}, so now is when to ask about the next one.${seen}` : busy ? `They buy most at this time of year: ${sea!.next90} of their ${sea!.year} paid creator posts in the last 12 months ran in the season ahead. ${name}'s last job was ${mstr(at)}.` : `They booked ${jobs.length > 1 ? `${name} ${jobs.length} times, the last` : `${name} once,`} in ${mstr(doneAt(job) || at)}.${seen}`,
      due_on: today, amount: job.rate ?? best, currency: job.currency, amount_basis: "last_paid", contact_name: d.contact_name || null, contact_email: d.contact_email || null,
      facts: [{ text: `${plural(jobs.length || 1, "job")} on record${total ? `, ${money(total, d.currency)} in all` : ""}`, date: at }], gaps: d.contact_email ? [] : ["Who to write to: nobody is saved on the deal"],
    } });
  }
  // one per brand, then a few per person: this year's cycle first, then size
  cands.sort((a, b) => held(i.open, b.spec) - held(i.open, a.spec) || Number(b.cycle) - Number(a.cycle) || (b.spec.amount || 0) - (a.spec.amount || 0));
  const seen: string[] = []; const n = new Map<string, number>(); const out: PlaySpec[] = [];
  for (const x of cands) {
    if (i.skip?.(x.spec)) continue;
    if (seen.some((s) => brandSimilarity(s, x.spec.brand) >= 0.75)) continue; seen.push(x.spec.brand);
    const o = x.spec.owner_id || ""; const k = n.get(o) || 0; if (k >= cap) continue; n.set(o, k + 1);
    out.push({ ...x.spec, due_on: workday(addDays(today, x.cycle ? 2 + k : 5 + 3 * k)) });
  }
  return out;
}

/** The address the team last wrote to at a brand, from the outreach log, for lines about deals with nobody saved on them. */
export function logContact(tracker: TrackerLite[], brand: string, dead: Set<string>): { email: string; at: string } | null {
  const key = trackerKey(plain(brand)); const rows = tracker.filter((r) => r.tab === "outreach" && r.brand_key === key && r.date_sent && r.contact_email).sort((a, b) => b.date_sent!.localeCompare(a.date_sent!));
  for (const r of rows) { const email = emailsIn(r.contact_email!).find((e) => !dead.has(normEmail(e))); if (email) return { email, at: r.date_sent! }; }
  return null;
}

// ── expand: the same buyer, a second creator ──────────────────────────────
/** `n` creators like ours the brand has paid in the last year, with a couple of names to show for it. */
export type LaneFit = { brand: string; roster_creator_id: string; n: number; proof: { handle: string; url: string | null; at: string | null }[] };
export function expandPlays(i: { deals: PlayDeal[]; threads: PlayThread[]; creators: PlayCreator[]; fits: LaneFit[]; terms: Term[]; tracker: TrackerLite[]; ownerFallback: string; perOwner?: number; skipBrands?: string[]; open?: Set<string>; skip?: Skip }, today: string): PlaySpec[] {
  const c = new Map(i.creators.map((x) => [x.id, x])); const cap = i.perOwner ?? 4; const out: { s: PlaySpec; n: number; v: number }[] = [];
  const byBrand = new Map<string, LaneFit[]>(); for (const f of i.fits) { const k = crmKey(brandCore(f.brand)); byBrand.set(k, [...(byBrand.get(k) || []), f]); }
  for (const [k, fits] of byBrand) {
    const paid = i.deals.filter((d) => paidFor(d) && crmKey(brandCore(d.brand)) === k && doneAt(d) && daysBetween(doneAt(d)!, today) <= 420).sort((a, b) => String(doneAt(b)).localeCompare(String(doneAt(a))));
    if (!paid.length) continue;
    const brand = brandCore(paid[0].brand); if ((i.skipBrands || []).some((s) => brandSimilarity(s, brand) >= 0.8)) continue;
    const had = new Set(i.deals.filter((d) => brandSimilarity(d.brand, brand) >= 0.75).map((d) => d.roster_creator_id));
    const met = new Set(i.threads.filter((t) => t.brand && t.roster_creator_id && brandSimilarity(t.brand, brand) >= 0.75).map((t) => t.roster_creator_id));
    const key = trackerKey(brand);
    const pick = fits.filter((f) => { const w = c.get(f.roster_creator_id); return !!w?.active && f.n >= 1 && !had.has(f.roster_creator_id) && !met.has(f.roster_creator_id) && !blockedBy(i.terms, f.roster_creator_id, brand, today)
      && !i.tracker.some((r) => r.tab === "outreach" && r.brand_key === key && r.date_sent && daysBetween(later(r.date_sent, r.last_touch || ""), today) <= 120 && sameCreator(r, w!)); }).sort((a, b) => b.n - a.n)[0];
    if (!pick) continue;
    const who = c.get(pick.roster_creator_id)!, last = paid[0], was = c.get(last.roster_creator_id);
    out.push({ n: pick.n, v: last.rate || 0, s: {
      dedupe_key: `expand:${k}:${who.id}`, kind: "expand", owner_id: last.owner_id || who.manager_id || i.ownerFallback, roster_creator_id: who.id, project_id: last.id, thread_id: last.thread_id || null, brand,
      title: `Introduce ${shortName(who.name)} to ${brand}`, why: `They booked ${was ? shortName(was.name) : "another creator"} in ${mstr(doneAt(last)!)} and pay creators like ${shortName(who.name)}${pick.n > 1 ? `: ${pick.n} in the last year` : ""}.`,
      due_on: today, amount: null, currency: "USD", amount_basis: "none", contact_name: last.contact_name || null, contact_email: last.contact_email || null,
      facts: [{ text: `Booked ${was?.name || "another creator"}${last.rate ? ` at ${money(last.rate, last.currency)}` : ""}`, date: doneAt(last) }, ...pick.proof.slice(0, 3).map((p) => ({ text: `Paid @${p.handle}`, date: p.at, url: p.url }))],
      gaps: [`${shortName(who.name)}'s interest in ${brand}`],
    } });
  }
  out.sort((a, b) => held(i.open, b.s) - held(i.open, a.s) || b.n - a.n || b.v - a.v); const n = new Map<string, number>(); const res: PlaySpec[] = [];
  for (const { s } of out) { if (i.skip?.(s)) continue; const o = s.owner_id || ""; const k = n.get(o) || 0; if (k >= cap) continue; n.set(o, k + 1); res.push({ ...s, due_on: workday(addDays(today, 6 + 2 * k)) }); }
  return res;
}

// ── acquire: they're spending on creators like ours ───────────────────────
export type Spender = { roster_creator_id: string; brand: string; website: string | null; category: string | null; creators: number; bookings: number; last_at: string; proof: { handle: string; followers: number | null; url: string | null; at: string }[]; contact?: { name: string | null; title: string | null; email: string } | null };
export function acquirePlays(i: { spenders: Spender[]; deals: PlayDeal[]; threads: PlayThread[]; creators: PlayCreator[]; terms: Term[]; tracker: TrackerLite[]; avoid?: Record<string, string[]>; ownerFallback: string; perCreator?: number; open?: Set<string>; skip?: Skip }, today: string): PlaySpec[] {
  const c = new Map(i.creators.map((x) => [x.id, x])); const cap = i.perCreator ?? 2; const n = new Map<string, number>(); const used: string[] = []; const out: PlaySpec[] = [];
  const on = (s: Spender) => (i.open?.has(`acquire:${crmKey(brandCore(s.brand))}:${s.roster_creator_id}`) ? 1 : 0);
  const list = i.spenders.filter((s) => s.creators >= 2 || s.bookings >= 3).sort((a, b) => on(b) - on(a) || b.creators - a.creators || b.bookings - a.bookings || b.last_at.localeCompare(a.last_at));
  for (const s of list) {
    const who = c.get(s.roster_creator_id); if (!who?.active || (n.get(who.id) || 0) >= cap) continue;
    const brand = brandCore(s.brand), key = trackerKey(brand), dom = (s.website || "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").toLowerCase();
    if (used.some((u) => brandSimilarity(u, brand) >= 0.8)) continue;                                            // one company, one creator, one person writing
    if (daysBetween(s.last_at.slice(0, 10), today) > 60) continue;
    if ((i.avoid?.[who.id] || []).some((a) => brandSimilarity(a, brand) >= 0.8)) continue;
    if (i.deals.some((d) => brandSimilarity(d.brand, brand) >= 0.75) || i.threads.some((t) => t.brand && brandSimilarity(t.brand, brand) >= 0.75)) continue;      // known to us already: that's a renewal, not a new brand
    const rows = i.tracker.filter((r) => r.brand_key === key || (!!dom && (r.domain === dom || exclusion(r)?.domain === dom)));
    if (rows.some((r) => exclusion(r)?.verdict === "exclude") || rows.some((r) => r.tab === "outreach" && r.date_sent && daysBetween(later(r.date_sent, r.last_touch || ""), today) <= 90) || rows.some((r) => /interested/i.test(r.status || ""))) continue;
    if (blockedBy(i.terms, who.id, brand, today, s.category) || i.skip?.({ kind: "acquire", brand, roster_creator_id: who.id, dedupe_key: `acquire:${crmKey(brand)}:${who.id}` })) continue;
    used.push(brand); const k = n.get(who.id) || 0; n.set(who.id, k + 1);
    out.push({
      dedupe_key: `acquire:${crmKey(brand)}:${who.id}`, kind: "acquire", owner_id: who.manager_id || i.ownerFallback, roster_creator_id: who.id, project_id: null, thread_id: null, brand,
      title: `Pitch ${brand} for ${shortName(who.name)}`, why: `Paid ${plural(s.creators, "creator")} like ${shortName(who.name)} since ${dstr(addDays(today, -120))}, most recently on ${dstr(s.last_at)}. Never pitched.`,
      due_on: workday(addDays(today, 8 + 4 * k)), amount: null, currency: "USD", amount_basis: "none", contact_name: s.contact?.name || null, contact_email: s.contact?.email || null,
      facts: s.proof.slice(0, 4).map((p) => ({ text: `Paid @${p.handle}${p.followers ? ` (${p.followers >= 1e6 ? (p.followers / 1e6).toFixed(1) + "M" : Math.round(p.followers / 1e3) + "K"})` : ""}`, date: p.at.slice(0, 10), url: p.url })),
      gaps: [...(s.contact?.email ? [`Whether ${s.contact.name ? first(s.contact.name) : "this contact"} still works there`] : ["Who books creators there"]), "Their budget"],
    });
  }
  return out;
}

// ── grow: fewer, bigger agreements ────────────────────────────────────────
/** How often a brand comes back to the same creators, from the index. */
export type Rebook = { brand: string; creators: number; rebooked: number };
export function growPlays(i: { deals: PlayDeal[]; creators: PlayCreator[]; terms: Term[]; rebooks: Rebook[]; ownerFallback: string; perOwner?: number; open?: Set<string>; skip?: Skip }, today: string): PlaySpec[] {
  const c = new Map(i.creators.map((x) => [x.id, x])); const out: PlaySpec[] = []; const cap = i.perOwner ?? 3;
  const pairs = new Map<string, PlayDeal[]>();
  for (const d of i.deals) if (paidFor(d) && !addOn(d) && c.get(d.roster_creator_id)?.active && doneAt(d) && daysBetween(doneAt(d)!, today) <= 400) { const k = pairKey(d.roster_creator_id, d.brand); pairs.set(k, [...(pairs.get(k) || []), d]); }
  for (const [k, list] of pairs) {
    if (list.length < 2) continue;
    list.sort((a, b) => String(doneAt(b)).localeCompare(String(doneAt(a)))); const d = list[0], who = c.get(d.roster_creator_id)!, brand = plain(d.brand);
    if (daysBetween(doneAt(d)!, today) > 180) continue;
    if (i.terms.some((t) => t.kind === "contract" && t.roster_creator_id === who.id && brandSimilarity(t.brand, brand) >= 0.7 && termActive(t, today))) continue;      // already on one agreement
    if (i.deals.some((x) => !x.offBooks && x.stage === "negotiating" && x.roster_creator_id === who.id && brandSimilarity(x.brand, brand) >= 0.7)) continue;            // or talking about the next one
    const total = list.filter((x) => x.currency === d.currency).reduce((s, x) => s + (x.rate || 0), 0); if (total < 3000) continue;
    out.push({
      dedupe_key: `package:${k}`, kind: "grow", owner_id: d.owner_id || who.manager_id || i.ownerFallback, roster_creator_id: who.id, project_id: d.id, thread_id: d.thread_id || null, brand,
      title: `Turn ${brand}'s single jobs with ${shortName(who.name)} into one agreement`, why: `${plural(list.length, "separate job")} since ${mstr(doneAt(list[list.length - 1])!)}, ${money(total, d.currency)} in all. There's no longer agreement on file.`,
      due_on: today, amount: total, currency: d.currency, amount_basis: "last_paid", contact_name: d.contact_name || null, contact_email: d.contact_email || null,
      facts: list.slice(0, 5).map((x) => ({ text: `${x.rate ? money(x.rate, x.currency) : "No amount on file"}`, date: doneAt(x) })), gaps: [`${shortName(who.name)}'s number for a longer agreement`],
    });
  }
  // a live negotiation for one video, with a brand that's known to come back to the same people
  for (const d of i.deals) {
    if (d.offBooks || d.stage !== "negotiating" || !c.get(d.roster_creator_id)?.active || (d.rate || 0) < 1500) continue;
    if (daysBetween((d.last_activity_at || d.created_at).slice(0, 10), today) > 30) continue;
    if (i.deals.some((x) => x.id !== d.id && !x.offBooks && !["negotiating", "lost"].includes(x.stage) && x.roster_creator_id === d.roster_creator_id && brandSimilarity(x.brand, d.brand) >= 0.75 && Math.abs(daysBetween(x.created_at.slice(0, 10), d.created_at.slice(0, 10))) <= 75)) continue;
    const r = i.rebooks.find((x) => brandSimilarity(x.brand, d.brand) >= 0.8); if (!r || r.rebooked < 2 || r.rebooked / Math.max(1, r.creators) < 0.25) continue;
    const who = c.get(d.roster_creator_id)!, brand = brandCore(d.brand);
    out.push({
      dedupe_key: `series:${d.id}`, kind: "grow", owner_id: d.owner_id || who.manager_id || i.ownerFallback, roster_creator_id: who.id, project_id: d.id, thread_id: d.thread_id || null, brand,
      title: `Ask ${brand} for a series, not one video`, why: `They come back to the same people: ${r.rebooked} of the ${r.creators} creators they've paid were booked again.`, due_on: today,
      amount: d.rate, currency: d.currency, amount_basis: d.accepted_at ? "offered" : "asked", facts: [{ text: `One-off price on the table: ${money(d.rate, d.currency)}`, date: (d.last_activity_at || d.created_at).slice(0, 10) }], gaps: [`${shortName(who.name)}'s price for more than one`],
    });
  }
  out.sort((a, b) => held(i.open, b) - held(i.open, a) || (b.amount || 0) - (a.amount || 0)); const n = new Map<string, number>(); const res: PlaySpec[] = [];
  for (const s of out) { if (i.skip?.(s)) continue; const o = s.owner_id || ""; const k = n.get(o) || 0; if (k >= cap) continue; n.set(o, k + 1); res.push({ ...s, due_on: workday(addDays(today, 7 + 3 * k)) }); }
  return res;
}

// ── moving on their own ───────────────────────────────────────────────────
export type PlayState = { status: "open" | "waiting"; status_at: string; follow_ups: number; /** for a waiting line, the day to follow up */ due_on?: string | null };
/**
 * What the emails say has happened to a line since it last changed hands: we wrote (now it's waiting on them), they wrote
 * back (it's ours again), or the follow-up day came with no answer (a week on unless someone picked a day; twice at most).
 * Null when nothing has.
 */
export function playFlow(p: PlayState, t: Pick<PlayThread, "last_inbound_at" | "last_outbound_at" | "ask"> | null | undefined, today: string): { status: "open" | "waiting"; moved: "sent" | "answered" | "quiet"; at: string; follow_ups: number } | null {
  const inb = t?.last_inbound_at || "", out = t?.last_outbound_at || "";
  if (p.status === "open") return out > p.status_at && out > inb ? { status: "waiting", moved: "sent", at: out, follow_ups: p.follow_ups } : null;
  if (inb > p.status_at && inb > out) return { status: "open", moved: "answered", at: inb, follow_ups: 0 };
  const since = later(p.status_at, out).slice(0, 10); const next = p.due_on && p.due_on > since ? p.due_on : addWorkdays(since, 5);
  return p.follow_ups < 2 && today >= next ? { status: "open", moved: "quiet", at: since, follow_ups: p.follow_ups + 1 } : null;
}

// ── what came of it ───────────────────────────────────────────────────────
/**
 * The deal a play turned into: same creator, same brand, and booked after the play was opened (contract signed, or newly
 * filed in the Brand Deal Tracker). A line that grew out of a finished job is won by the next one, never by that job.
 */
export function wonBy(p: { kind?: PlayKind; dedupe_key?: string; roster_creator_id: string | null; brand: string; project_id: string | null; created_at: string }, deals: PlayDeal[]): PlayDeal | null {
  const past = p.kind === "renew" || p.kind === "expand" || !!p.dedupe_key?.startsWith("package:") ? p.project_id : null;
  const at = (d: PlayDeal) => d.booked_at || (d.booked_month && !["negotiating", "lost"].includes(d.stage) ? d.created_at : null);
  const signed = deals.filter((d) => !d.offBooks && d.id !== past && at(d) && at(d)! > p.created_at && d.roster_creator_id === p.roster_creator_id && (d.id === p.project_id || brandSimilarity(d.brand, p.brand) >= 0.75));
  return signed.sort((a, b) => at(a)!.localeCompare(at(b)!))[0] || null;
}

// ── the inbox's copy of a deal the trackers already have ──────────────────
export type TwinDeal = { id: string; roster_creator_id: string; brand: string; stage: Stage; rate: number | null; currency: string; thread_id: string | null; accepted_at: string | null; booked_at: string | null; live_at: string | null; invoice_sent_at: string | null; tracked: boolean; fromInbox: boolean; created_at: string; offBooks?: boolean };
/** A deal that was already posted, invoiced or paid by then: an earlier job, not this one. */
const doneBefore = (k: TwinDeal, day: string) => (!!k.live_at && k.live_at < addDays(day, -3)) || (!!k.invoice_sent_at && k.invoice_sent_at < addDays(day, -3)) || ["paid", "paid_out"].includes(k.stage);
/**
 * A deal the inbox reader opened, and the same deal arriving later from a tracker. Only the sure ones are paired:
 * same creator, same brand, and either the same email thread or the same money within a few weeks. Two jobs for one
 * brand stay apart: if the tracker's row was already live or invoiced before this one was agreed, it's another job.
 */
export function inboxTwins(deals: TwinDeal[]): { dup: string; keep: string; why: "thread" | "amount" }[] {
  const out: { dup: string; keep: string; why: "thread" | "amount" }[] = []; const used = new Set<string>();
  const near = (a: number | null, b: number | null) => a != null && b != null && Math.abs(a - b) <= Math.max(1, 0.02 * Math.max(a, b));
  for (const dup of deals) {
    if (!dup.fromInbox || dup.tracked || dup.offBooks || dup.stage !== "negotiating" || used.has(dup.id)) continue;
    const started = (dup.accepted_at || dup.created_at).slice(0, 10);
    const c = deals.filter((k) => k.id !== dup.id && k.tracked && !k.offBooks && !used.has(k.id) && k.roster_creator_id === dup.roster_creator_id && k.stage !== "lost" && k.stage !== "negotiating" && brandSimilarity(k.brand, dup.brand) >= 0.75 && !doneBefore(k, started));
    const byThread = c.filter((k) => dup.thread_id && k.thread_id === dup.thread_id);
    const byMoney = c.filter((k) => k.currency === dup.currency && near(k.rate, dup.rate) && Math.abs(daysBetween(k.created_at.slice(0, 10), started)) <= 45);
    const hit = byThread.length === 1 ? { k: byThread[0], why: "thread" as const } : byMoney.length === 1 ? { k: byMoney[0], why: "amount" as const } : null;
    if (hit) { out.push({ dup: dup.id, keep: hit.k.id, why: hit.why }); used.add(dup.id); used.add(hit.k.id); }
  }
  return out;
}

// ── pitches an agreement has since closed ─────────────────────────────────
export type Clash = { key: string; owner_id: string | null; roster_creator_id: string; project_id: string | null; title: string; detail: string };
/**
 * Pitches from the last 60 days, and deals still in progress, for a brand that an agreement keeps this creator from working
 * with. The pitch may have been fine the day it went out; what matters is that nobody says yes to the answer.
 */
export function clashChecks(i: { threads: PlayThread[]; deals: PlayDeal[]; tracker: TrackerLite[]; terms: Term[]; creators: PlayCreator[]; ownerFallback: string }, today: string): Clash[] {
  const c = new Map(i.creators.map((x) => [x.id, x])); const out = new Map<string, Clash & { at: string }>();
  const says = (t: Term) => `The ${t.brand} ${t.basis === "signed" ? "agreement" : t.basis === "draft" ? "draft agreement" : "emails"} ${t.basis === "email" ? "close" : "closes"} ${t.what.replace(/^./, (x) => x.toLowerCase())}${t.ends_on ? `${t.what.includes(",") ? "," : ""} until ${dstr(t.ends_on, t.ends_on.slice(0, 4) !== today.slice(0, 4))}` : t.ends_note ? `: ${t.ends_note}` : ""}.`;
  const see = (id: string | null, raw: string | null, at: string, deal?: PlayDeal, owner?: string | null) => {
    const who = id ? c.get(id) : undefined; const brand = raw ? plain(raw) : ""; if (!who?.active || !brand) return;
    const t = blockedBy(i.terms, who.id, brand, today); if (!t) return;
    const key = `clash:${pairKey(who.id, brand)}`; const had = out.get(key); if (had && (had.project_id || (!deal && had.at >= at))) return;
    const name = shortName(who.name); const base = { key, at, owner_id: owner || deal?.owner_id || who.manager_id || i.ownerFallback, roster_creator_id: who.id, project_id: deal?.id || null };
    out.set(key, deal ? { ...base, title: `${brand} x ${name} clashes with the ${t.brand} ${t.basis === "signed" ? "agreement" : "terms"}`, detail: says(t) } : { ...base, title: `${brand} got a pitch for ${name} on ${dstr(at)}`, detail: `${says(t)} If they answer, offer dates after that, or somebody else.` });
  };
  for (const d of i.deals) if (!d.offBooks && ["negotiating", "booked", "production"].includes(d.stage)) see(d.roster_creator_id, d.brand, d.created_at.slice(0, 10), d);
  for (const t of i.threads) { const at = (t.last_outbound_at || "").slice(0, 10); if (at && daysBetween(at, today) <= 60) see(t.roster_creator_id, t.brand, at, undefined, t.owner_id); }
  for (const r of i.tracker) if (r.tab === "outreach" && r.date_sent && daysBetween(r.date_sent, today) <= 60) for (const id of r.creator_ids || []) see(id, r.brand || r.brand_key, r.date_sent);
  return [...out.values()].map(({ at: _at, ...x }) => x);
}

// ── records that disagree ─────────────────────────────────────────────────
export type BookRow = TwinDeal & { owner_id: string | null; /** what the deal's email thread says it's about */ thread?: { creator: string | null; brand: string | null } | null };
export type BookCheck = { key: string; project_id: string; owner_id: string | null; roster_creator_id: string; title: string; detail: string };
/**
 * Places where two records can't both be right: a deal listed twice, one filed under the wrong creator, an amount the signed
 * agreement contradicts, an invoice from before the deal existed. It only points; a person decides which one is true.
 */
export function bookChecks(i: { deals: BookRow[]; creators: PlayCreator[]; terms: Term[]; ownerFallback: string }, today: string): BookCheck[] {
  const c = new Map(i.creators.map((x) => [x.id, x])); const out: BookCheck[] = []; const said = new Set<string>();
  const live = i.deals.filter((d) => !d.offBooks && d.stage !== "lost"); const open = live.filter((d) => d.stage !== "paid_out"); const name = (id: string | null) => shortName((id && c.get(id)?.name) || "someone else"); const cash = (d: BookRow) => (d.rate ? money(d.rate, d.currency) : "no amount");
  const add = (d: BookRow, key: string, title: string, detail: string) => { if (said.has(d.id)) return; said.add(d.id); out.push({ key: `${key}:${d.id}`, project_id: d.id, owner_id: d.owner_id || c.get(d.roster_creator_id)?.manager_id || i.ownerFallback, roster_creator_id: d.roster_creator_id, title, detail }); };
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, 0.01 * Math.max(a, b));
  for (const d of open) {
    const b = brandCore(d.brand), who = name(d.roster_creator_id);
    // the same job from two places
    const twin = d.fromInbox && !d.tracked ? open.find((k) => k.id !== d.id && k.tracked && k.roster_creator_id === d.roster_creator_id && brandSimilarity(k.brand, d.brand) >= 0.75 && !doneBefore(k, (d.accepted_at || d.created_at).slice(0, 10)) && Math.abs(daysBetween(k.created_at.slice(0, 10), d.created_at.slice(0, 10))) <= 60) : undefined;
    if (twin) { add(d, "twin", `${b} x ${who} is on the board twice`, `One came from an email (${cash(d)}), one from a tracker (${cash(twin)}). If it's one job, open this one and merge it.`); continue; }
    const half = d.tracked && d.rate ? open.find((k) => k.id !== d.id && k.tracked && k.roster_creator_id === d.roster_creator_id && k.currency === d.currency && !!k.rate && near(k.rate, d.rate! * 2) && brandSimilarity(k.brand, d.brand) >= 0.75) : undefined;
    if (half) { add(d, "half", `${b} x ${who}: is ${cash(d)} the first half of ${cash(half)}?`, "Two rows, one exactly half the other. If it's an instalment, it's being counted twice."); continue; }
    // filed under the wrong person, or hanging off somebody else's email
    if (d.fromInbox && !d.tracked && d.thread?.creator && d.thread.creator !== d.roster_creator_id) { add(d, "creator", `${b} is filed under ${who}, but the email is about ${name(d.thread.creator)}`, "Open the email, then move the deal or remove it."); continue; }
    if (d.fromInbox && !d.tracked && d.thread?.brand && brandSimilarity(d.thread.brand, d.brand) < 0.5) { add(d, "thread", `${b} x ${who} came from the ${brandCore(d.thread.brand)} email`, "The email on this deal is about another brand, so the deal may be somebody else's."); continue; }
    if (!c.get(d.roster_creator_id)?.active && d.stage === "negotiating") { add(d, "left", `${b} is still open under ${who}, who has left`, "Move it to whoever it's for now, or remove it."); continue; }
    // an invoice or a post from before anyone had agreed to it belongs to an earlier job
    const early = d.accepted_at ? [["invoice", d.invoice_sent_at], ["post", d.live_at]].find(([, at]) => at && at < addDays(d.accepted_at!, -3)) : undefined;
    if (early) { add(d, "early", `${b} x ${who} shows ${early[0] === "invoice" ? "an invoice" : "a post"} from before it was agreed`, `${early[0] === "invoice" ? "Invoice" : "Post"} dated ${dstr(early[1]!)}, agreed ${dstr(d.accepted_at!)}. It probably belongs to an earlier job, which would make this one look finished when it isn't.`); continue; }
  }
  // the signed agreement names one price and no record of the job matches it
  for (const t of i.terms) {
    if (t.kind !== "contract" || t.basis !== "signed" || t.price == null) continue;
    const mine = live.filter((d) => d.roster_creator_id === t.roster_creator_id && brandSimilarity(d.brand, t.brand) >= 0.75 && (!t.starts_on || d.created_at.slice(0, 10) >= addDays(t.starts_on, -60))); const cur = mine.filter((d) => d.currency === (t.currency || "USD") && d.rate != null);
    // paid in parts is still one price: a monthly retainer, two halves, three packages
    const parts = (d: BookRow) => { const n = Math.round(t.price! / d.rate!); return n >= 1 && n <= 24 && near(d.rate! * n, t.price!); };
    if (!cur.length || cur.some(parts) || near(cur.reduce((s, d) => s + d.rate!, 0), t.price!)) continue;
    const d = cur.sort((a, b) => b.created_at.localeCompare(a.created_at))[0]; add(d, "amount", `${brandCore(d.brand)} x ${name(d.roster_creator_id)}: the board says ${cash(d)}, the agreement says ${money(t.price, t.currency || "USD")}`, `${t.source_name || "The signed agreement"} is linked on ${name(d.roster_creator_id)}'s page.`);
  }
  return out;
}
