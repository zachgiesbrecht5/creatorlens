// CRM core. Pure functions shared by the worker (sheet sync, inbox reader, nudges)
// and the web app (stages, weeks, formatting). No I/O, no clocks unless passed in.

// ── stages ────────────────────────────────────────────────────────────────
export type Stage = "negotiating" | "booked" | "production" | "live" | "invoiced" | "paid" | "paid_out" | "lost";
export const STAGES: Stage[] = ["negotiating", "booked", "production", "live", "invoiced", "paid", "paid_out"];
export const STAGE_LABEL: Record<Stage, string> = {
  negotiating: "Negotiating", booked: "Booked", production: "In production", live: "Live",
  invoiced: "Invoiced", paid: "Brand paid", paid_out: "Paid out", lost: "Lost",
};
const rank = (s: Stage | null) => (s ? STAGES.indexOf(s) : -1);

export type DealLike = {
  status?: string | null; live_at?: string | null; invoice_sent_at?: string | null;
  brand_paid_at?: string | null; paid_at?: string | null; ledger_status?: string | null; lost_reason?: string | null;
};
/** Taken off the board by hand, or folded into another deal. It stays off, whatever the trackers go on to say about its rows. */
export const offBooks = (d: { lost_reason?: string | null }) => /^(removed|merged)\b/i.test(String(d.lost_reason || ""));

/** What the Invoice + Payment Tracker's status column says, as a stage. */
export function ledgerStage(raw: string | null | undefined): Stage | null {
  const s = String(raw || "").toLowerCase().trim();
  if (!s) return null;
  if (/cancel|void|dead|lost/.test(s)) return "lost";
  if (/paid\s*(out\s*)?to\s*creator|paid\s*out|creator\s*paid|complete/.test(s)) return "paid_out";
  if (/^paid|received|paid\s*to\s*rootfor|payment\s*in/.test(s)) return "paid";
  if (/overdue|late|invoic|awaiting|pending\s*payment|sent/.test(s)) return "invoiced";
  return null;
}

/** A deal's stage is the furthest point any signal has reached: its own status, the dated facts, the ledger. */
export function dealStage(d: DealLike): Stage {
  if (offBooks(d)) return "lost";
  const s = String(d.status || "").toLowerCase();
  const fromLedger = ledgerStage(d.ledger_status);
  if (fromLedger === "lost") return "lost";
  const fromStatus: Stage | null = s === "negotiating" ? "negotiating" : s === "confirmed" ? "booked" : s === "in_production" ? "production"
    : s === "delivered" ? "live" : s === "invoiced" ? "invoiced" : s === "paid" ? "paid_out" : null;
  const fromFacts: Stage | null = d.paid_at ? "paid_out" : d.brand_paid_at ? "paid" : d.invoice_sent_at ? "invoiced" : d.live_at ? "live" : null;
  const best = [fromStatus, fromFacts, fromLedger].reduce<Stage | null>((a, b) => (rank(b) > rank(a) ? b : a), null);
  if ((s === "cancelled" || s === "lost") && rank(best) < rank("invoiced")) return "lost";
  return best || "booked";
}

const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
/**
 * How many posts a deal needs before it's finished, going by its deliverables. The largest count wins and they're never
 * added up, because "2 Reels, 2 Shorts" is usually the same two videos. TikToks and Stories don't count: the scanner can't see them.
 */
export function postsOwed(deliverables: string | null | undefined): number {
  let most = 1;
  for (const m of String(deliverables || "").toLowerCase().matchAll(/(?<![\w–-])(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s*x?\s+((?:[a-z][\w-]*\s+){0,3}?)(reels?|videos?|posts?|shorts?|carousels?)\b/g)) {
    if (/tiktok|stor(y|ies)|^(sec|min|hour|day|week|month|year|frame|round|hook)/.test(m[2])) continue;
    const n = COUNT[m[1]] || Number(m[1]); if (n > most && n <= 12) most = n;
  }
  return most;
}

/** The status + facts to write when someone moves a deal to a stage by hand. */
export function stagePatch(stage: Stage, today: string): Record<string, unknown> {
  switch (stage) {
    case "negotiating": return { status: "negotiating", visible: false };
    case "booked": return { status: "confirmed" };
    case "production": return { status: "in_production" };
    case "live": return { status: "delivered", live_at: today };
    case "invoiced": return { status: "invoiced", invoice_sent_at: today };
    case "paid": return { status: "invoiced", brand_paid_at: today };
    case "paid_out": return { status: "paid", paid_at: today };
    case "lost": return { status: "lost" };
  }
}

// ── text normalising ──────────────────────────────────────────────────────
export const stripAccents = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
export function crmKey(s: unknown): string {
  return stripAccents(String(s ?? "")).toLowerCase().replace(/&/g, " and ").replace(/\b(the|inc|llc|ltd|corp|company)\b/g, " ").replace(/[^a-z0-9]/g, "");
}

/** The brand inside a tracker cell: "50% - Starbucks", "Purina (Fancy Feast)", "La Roche-Posay - Glass Skin" -> the brand alone. */
export function brandCore(raw: unknown): string {
  const orig = String(raw ?? "").trim();
  let s = stripAccents(orig);
  s = s.replace(/^\s*\d{1,3}\s*%\s*[-–—:]?\s*/, "");
  s = s.replace(/\s*\([^)]*\)\s*/g, " ");
  s = s.replace(/\s+\d{1,3}\s*%.*$/, "");
  s = s.replace(/\s*[-–—|:]\s+.*$/, "");
  s = s.replace(/\s+[x×]\s+.*$/i, "");
  s = s.replace(/\s+(\d+\s*(days?|months?)\s*)?(of\s+)?(paid\s+)?(usage|syndication|whitelisting|extension|add[- ]?on|remaining payment|bonus)\b.*$/i, "");
  s = s.replace(/[?!]+$/, "").replace(/\s+/g, " ").trim();
  return s || orig;
}

function bigrams(s: string): string[] { const out: string[] = []; for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2)); return out; }
export function dice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const A = bigrams(a), B = bigrams(b); const pool = new Map<string, number>();
  for (const g of A) pool.set(g, (pool.get(g) || 0) + 1);
  let hit = 0; for (const g of B) { const n = pool.get(g) || 0; if (n > 0) { hit++; pool.set(g, n - 1); } }
  return (2 * hit) / (A.length + B.length);
}

/** 0..1: how likely two brand strings are the same brand. 0.7+ is a match; typos and suffixes pass, different brands don't. */
export function brandSimilarity(a: unknown, b: unknown): number {
  const ca = brandCore(a), cb = brandCore(b);
  const ka = crmKey(ca), kb = crmKey(cb);
  if (!ka || !kb) return 0;
  if (ka === kb || crmKey(a) === crmKey(b)) return 1;
  const [s, l] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  if (s.length >= 4 && l.startsWith(s)) return 0.9;
  if (s.length >= 5 && l.includes(s)) return 0.8;
  const d = dice(ka, kb);
  if (d >= 0.82) return 0.78;
  if (d >= 0.72 && Math.abs(ka.length - kb.length) <= 2) return 0.7;
  // one side is a single word ("Febreeze") and the other leads with it ("Febreze Small Spaces")
  const ta = ca.split(/\s+/), tb = cb.split(/\s+/);
  if (ta.length === 1 || tb.length === 1) {
    const fa = crmKey(ta[0]), fb = crmKey(tb[0]);
    if (fa.length >= 5 && fb.length >= 5 && (fa === fb || dice(fa, fb) >= 0.85)) return 0.75;
  }
  return 0;
}

export function parseMoney(v: unknown): number | null {
  const m = String(v ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return isFinite(n) && n > 0 ? n : null;
}
export function parseNetTerms(v: unknown): number | null {
  const m = String(v ?? "").match(/net\s*(\d{1,3})/i);
  return m ? Number(m[1]) : null;
}
/** "2/11/2026", "2026-02-11", "02/11/26" -> "2026-02-11" (month first, the way the sheets are written). */
export function parseSheetDate(v: unknown): string | null {
  const t = String(v ?? "").trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]);
  return null;
}
function iso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// ── months ────────────────────────────────────────────────────────────────
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;
/** Month numbers named in a cell, in order: "Oct and Nov" -> [10, 11]; "December - Feb" -> [12, 1, 2]; "Mid-Sept" -> [9]. */
export function monthsIn(text: unknown): number[] {
  const t = String(text ?? "");
  const found = [...t.matchAll(MONTH_RE)].map((m) => MONTHS.indexOf(m[1].toLowerCase().slice(0, 3)) + 1);
  if (found.length === 2 && found[0] !== found[1] && /[-–—]|\bto\b|through|thru/i.test(t.replace(/mid-/gi, ""))) {
    const out: number[] = []; for (let m = found[0]; ; m = (m % 12) + 1) { out.push(m); if (m === found[1] || out.length > 12) break; }
    return out;
  }
  return [...new Set(found)];
}
const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}-01`;
const monthIndex = (isoDate: string) => Number(isoDate.slice(0, 4)) * 12 + Number(isoDate.slice(5, 7)) - 1;
/** First-of-month for month `m`, in the year that puts it within [anchor - back, anchor + (11 - back)] months of the anchor. */
export function monthNear(m: number, anchorIso: string, back: number): string {
  const a = monthIndex(anchorIso); const y = Number(anchorIso.slice(0, 4));
  for (const cand of [y - 1, y, y + 1]) { const diff = cand * 12 + (m - 1) - a; if (diff >= -back && diff <= 11 - back) return ym(cand, m); }
  return ym(y, m);
}
export function monthLabel(isoDate: string | null | undefined, long = false): string {
  if (!isoDate) return "";
  const m = Number(isoDate.slice(5, 7)) - 1;
  return new Date(Date.UTC(Number(isoDate.slice(0, 4)), m, 1)).toLocaleDateString("en-US", { month: long ? "long" : "short", timeZone: "UTC" });
}

// ── roster matching ───────────────────────────────────────────────────────
export type RosterLite = { id: string; name: string; handle?: string | null; aliases?: string[] | null; emails?: string[] | null; creator_email?: string | null };
/** What the team calls a creator: Milo for "Speedy Drives (Milo)" or "MiloGoesLive", Rosa for "Kitchen by Rosa", "ABC Tech" as it is, and otherwise the first name. */
export function shortName(name: string | null | undefined): string {
  const n = String(name || "").trim(); const inside = n.match(/\(([^)]+)\)\s*$/)?.[1]?.trim(); if (inside) return inside;
  const by = n.match(/\sby\s+(\S+)$/i)?.[1] || n.match(/^([A-Z][a-z]{2,})Goes[A-Z]/)?.[1]; if (by) return by;
  const [a, b] = n.split(/\s+/); return b && /^[A-Z0-9]{2,5}$/.test(a) ? `${a} ${b}` : a;
}
/** The roster creator a tracker cell means ("Andy" is Andy Yen, "Cafe Andy" is CafeAndy). Null when it's nobody or ambiguous. */
export function matchCreator(cell: unknown, roster: RosterLite[]): RosterLite | null {
  const k = crmKey(cell); if (!k) return null;
  const exact = roster.filter((r) => crmKey(r.name) === k || (r.aliases || []).some((a) => crmKey(a) === k) || crmKey(r.handle) === k);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const first = roster.filter((r) => crmKey(r.name.split(/\s+/)[0]) === k);
  if (first.length === 1) return first[0];
  const loose = roster.filter((r) => { const n = crmKey(r.name); return k.length >= 5 && (n.startsWith(k) || k.startsWith(n)); });
  return loose.length === 1 ? loose[0] : null;
}
export const normEmail = (e: unknown) => { const s = String(e ?? "").toLowerCase().trim(); const m = s.match(/([a-z0-9._%+-]+)@([a-z0-9.-]+\.[a-z]{2,})/); return m ? `${m[1].replace(/\./g, "").replace(/\+.*$/, "")}@${m[2]}` : ""; };
export const emailsIn = (s: unknown): string[] => [...String(s ?? "").toLowerCase().matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g)].map((m) => m[0]);
export const domainOf = (e: unknown) => { const m = String(e ?? "").toLowerCase().match(/@([a-z0-9.-]+\.[a-z]{2,})/); return m ? m[1] : ""; };

const GENERIC = new Set(["cafe", "the", "team", "studio", "official", "tech", "mr", "mrs", "dr"]);
/** One-word names a creator goes by (first name, one-word aliases), minus words too generic to mean them. */
const singleNames = (r: RosterLite) => [r.name.trim().split(/\s+/)[0], ...(r.aliases || []).filter((a) => !/\s/.test(a.trim()))].filter((n) => n.length >= 3 && !GENERIC.has(n.toLowerCase()));

export type CreatorHit = { id: string; strength: "address" | "handle" | "name" | "subject" };
/**
 * Which roster creators a message is about, best evidence first: named in the subject, then an address on the
 * message, then a mention in the body. Addresses and @handles are trusted; a bare first name only counts in an
 * "A x B" subject.
 */
export function findCreators(msg: { subject: string; body: string; addresses: string[] }, roster: RosterLite[], teamNames: string[] = []): CreatorHit[] {
  const team = new Set(teamNames.map((n) => crmKey(n)));      // a creator alias that is also a teammate's first name can't be trusted in a subject
  const hits = new Map<string, CreatorHit["strength"]>(); const rank = new Map<string, number>();
  // rank: 0 named in the subject, 1 an address on the message, 2 a mention further down
  const put = (id: string, s: CreatorHit["strength"], at: number) => { if (!hits.has(id)) hits.set(id, s); rank.set(id, Math.min(rank.get(id) ?? 9, at)); };
  const addr = new Set(msg.addresses.map(normEmail).filter(Boolean));
  const subj = stripAccents(msg.subject || ""); const head = stripAccents((msg.subject || "") + "\n" + (msg.body || "").slice(0, 1500));
  const headLow = head.toLowerCase(), subjLow = subj.toLowerCase();
  const word = (needle: string, hay: string) => new RegExp(`(^|[^a-z0-9])${needle.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i").test(hay);
  for (const r of roster) {
    const mine = [...(r.emails || []), r.creator_email || ""].map(normEmail).filter(Boolean);
    if (mine.some((e) => addr.has(e))) put(r.id, "address", 1);
    const h = String(r.handle || "").replace(/^@/, "").toLowerCase();
    const handleIn = (hay: string) => !!h && (hay.includes("@" + h) || (h.length >= 6 && word(h, hay)));
    if (handleIn(headLow)) put(r.id, "handle", handleIn(subjLow) ? 0 : 2);
    const names = [r.name, ...(r.aliases || [])].filter((n) => n && n.trim().split(/\s+/).length >= 2);
    if (names.some((n) => word(stripAccents(n), head))) put(r.id, "name", names.some((n) => word(stripAccents(n), subj)) ? 0 : 2);
  }
  // "Tiffany x Shutterfly": a part of an "A x B" subject that is a creator, or carries a creator's single-word name
  const parts = cleanSubject(subj).split(/\s+[x×+&]\s+|\s+and\s+/i);
  if (parts.length >= 2) for (const raw of parts) {
    let p = raw.replace(/\(@?[\w.]+\)|@[\w.]+/g, " "); if (p.includes(":")) p = p.slice(p.lastIndexOf(":") + 1); p = p.replace(/\s+/g, " ").trim();
    if (team.has(crmKey(p))) continue;
    const whole = matchCreator(p, roster);
    if (whole) { put(whole.id, "subject", 0); continue; }
    for (const r of roster) {
      if (rank.get(r.id) === 0) continue;
      const hit = singleNames(r).find((n) => !team.has(crmKey(n)) && word(n, p));
      if (hit && matchCreator(hit, roster)?.id === r.id) put(r.id, "subject", 0);
    }
  }
  return [...hits].map(([id, strength]) => ({ id, strength })).sort((a, b) => (rank.get(a.id) ?? 9) - (rank.get(b.id) ?? 9));
}

// ── subjects ──────────────────────────────────────────────────────────────
export function cleanSubject(s: unknown): string {
  let t = String(s ?? "").trim();
  for (let i = 0; i < 8; i++) { const n = t.replace(/^\s*(?:(?:re|fwd?|fw|aw|tr)\s*:|\[(?:external|ext|e)\]|external:)\s*/i, ""); if (n === t) break; t = n; }
  return t.trim();
}
export const isOfferSubject = (s: unknown) => /^\s*offer\b\s*[:\-–]/i.test(cleanSubject(s));
/** The brand in a subject like "Tiffany @tiffanylinchen x Shutterfly" or "LIT x Tiana Michele | The Arc". */
export function subjectBrand(subject: unknown, roster: RosterLite[]): string | null {
  const t = cleanSubject(subject).replace(/^\s*offer\b\s*[:\-–]\s*/i, "");
  const tidy = (p: string) => {
    let s = p.replace(/\(@?[\w.]+\)|@[\w.]+/g, " ");
    if (s.includes(":")) s = s.slice(s.lastIndexOf(":") + 1);
    s = s.replace(/\s+[|–—]\s+.*$/, "").replace(/\s+-\s+.*$/, "");
    s = s.replace(/\b(collab(oration)?s?|partnerships?|campaign|opportunity|proposal|inquiry|sponsorship|paid|brand deal|influencer|creator)\b.*$/i, "");
    s = s.replace(/^(inquiry|intro|introduction|update on|quick turn|hello from|hi from)\s+/i, "");
    return s.replace(/\s+/g, " ").trim();
  };
  const parts = t.split(/\s+[x×]\s+/i);
  if (parts.length < 2) { const lone = tidy(t); return isOfferSubject(subject) && lone.length >= 2 && lone.length <= 40 && !mentionsRoster(lone, roster) ? lone : null; }
  for (const p of parts) {
    if (/rootfor/i.test(p) || mentionsRoster(p, roster)) continue;
    const b = tidy(p);
    if (b.length >= 2 && b.length <= 40) return b;
  }
  return null;
}
function mentionsRoster(part: string, roster: RosterLite[]): boolean {
  const low = stripAccents(part).toLowerCase();
  return roster.some((r) => {
    const h = String(r.handle || "").replace(/^@/, "").toLowerCase();
    if (h && low.includes(h)) return true;
    return [r.name, ...singleNames(r), ...(r.aliases || [])].some((n) => n.length >= 3 && new RegExp(`(^|[^a-z0-9])${stripAccents(n).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(low));
  });
}

// ── tracker sheets ────────────────────────────────────────────────────────
export type BookingRow = {
  key: string; creatorName: string; brand: string; rate: number | null; currency: string; monthText: string; bookedMonth: string; projectMonth: string | null; commission: number | null;
  /** column K: who booked it ("Tristan", "Karli Deal"), first name only */
  credit: string | null;
  /** column L says the deal is off ("Cancelled", "Lost", "Fell through") */
  cancelled: boolean;
};
/**
 * Brand Deal Tracker. Rows sit under "<Month> Bookings" banners; the banner is the month the deal was booked.
 * The banners carry no year, so years are counted back from the last one (the latest month that isn't in the future).
 * Rows above the first banner and below the last section's end (two blank rows) are ignored. Column K names who
 * booked the deal (it gets the credit); a column L note like "Cancelled" takes the deal off the books.
 */
export function parseBookings(values: string[][], todayIso: string): BookingRow[] {
  type Sec = { at: number; month: number; year: number };
  const secs: Sec[] = [];
  values.forEach((r, i) => { const m = String(r?.[0] ?? "").match(/^\s*([A-Za-z]+)\.?\s+bookings\b/i); const mm = m ? monthsIn(m[1])[0] : 0; if (mm) secs.push({ at: i, month: mm, year: 0 }); });
  if (!secs.length) return [];
  const ty = Number(todayIso.slice(0, 4)), tm = Number(todayIso.slice(5, 7));
  for (let i = secs.length - 1; i >= 0; i--) {
    if (i === secs.length - 1) secs[i].year = secs[i].month <= tm ? ty : ty - 1;
    else secs[i].year = secs[i].month > secs[i + 1].month ? secs[i + 1].year - 1 : secs[i + 1].year;
  }
  const out: BookingRow[] = []; const seen = new Map<string, number>();
  secs.forEach((s, si) => {
    const end = si + 1 < secs.length ? secs[si + 1].at : values.length;
    let blanks = 0;
    for (let i = s.at + 1; i < end; i++) {
      const r = values[i] || [];
      const creatorName = String(r[0] ?? "").trim(), brand = String(r[1] ?? "").trim();
      if (!creatorName && !brand) { if (++blanks >= 2) break; continue; }
      blanks = 0;
      const rate = parseMoney(r[2]);
      if (!creatorName || !brand || rate == null) continue;
      const bookedMonth = ym(s.year, s.month);
      const months = monthsIn(r[3]);
      const projectMonth = months.length ? monthNear(months[0], bookedMonth, 3) : null;
      const cur = r.slice(4).map((c) => String(c ?? "").trim().toUpperCase()).find((c) => c === "USD" || c === "CAD") || "USD";
      const base = `b:${crmKey(creatorName)}:${crmKey(brand)}:${bookedMonth.slice(0, 7)}:${projectMonth ? projectMonth.slice(0, 7) : crmKey(r[3])}`;
      const n = (seen.get(base) || 0) + 1; seen.set(base, n);
      const credit = String(r[10] ?? "").replace(/\b(deal|booked|by)\b/gi, "").trim().split(/\s+/)[0] || null;
      const cancelled = /\b(cancel+ed|cancel+ation|lost|fell through)\b/i.test(String(r[11] ?? "")) || /\bcancel+ed\b/i.test(String(r[10] ?? ""));
      out.push({ key: n > 1 ? `${base}:${n}` : base, creatorName, brand, rate, currency: cur, monthText: String(r[3] ?? "").trim(), bookedMonth, projectMonth, commission: parseMoney(r[8]), credit: credit && !/^cancel/i.test(credit) ? credit : null, cancelled });
    }
  });
  return out;
}

export type LedgerRow = {
  key: string; creatorName: string; brand: string; monthText: string; projectMonth: string | null; rate: number | null; currency: string;
  statusRaw: string; netTerms: number | null; expectedPayment: string | null; actualPayment: string | null;
  creatorEarnings: number | null; houseEarnings: number | null; notes: string | null;
};
/** Invoice + Payment Tracker tab. Columns are found by header name; the project month's year comes from the payment dates around it. */
export function parseLedger(values: string[][], tabYear: number): LedgerRow[] {
  const h = values.findIndex((r) => (r || []).some((c) => /^\s*brand\s*$/i.test(String(c))) && (r || []).some((c) => /creator/i.test(String(c))));
  if (h < 0) return [];
  const hdr = values[h].map((c) => String(c ?? "").toLowerCase().trim());
  const col = (re: RegExp) => hdr.findIndex((x) => re.test(x));
  const c = {
    brand: col(/^brand$/), creator: col(/^creator$/), month: col(/^month/), rate: col(/^rate$|^amount$|invoice amount/), cur: col(/cad|usd|currency/),
    status: col(/^status/), net: col(/^net/), expected: col(/expected/), actual: col(/actual/), ce: col(/creator earn/), he: col(/rootfor earn|agency earn|commission/), notes: col(/^notes?/),
  };
  if (c.brand < 0 || c.creator < 0) return [];
  const out: LedgerRow[] = []; const seen = new Map<string, number>(); const lastAnchor = new Map<string, string>();
  for (const r of values.slice(h + 1)) {
    const g = (i: number) => (i >= 0 ? String(r?.[i] ?? "").trim() : "");
    const brand = g(c.brand), creatorName = g(c.creator);
    if (!brand || !creatorName) continue;
    const expectedPayment = parseSheetDate(g(c.expected)), actualPayment = parseSheetDate(g(c.actual));
    const ck = crmKey(creatorName);
    const anchor = expectedPayment || actualPayment || lastAnchor.get(ck) || `${tabYear}-06-01`;
    if (expectedPayment || actualPayment) lastAnchor.set(ck, anchor);
    const months = monthsIn(g(c.month));
    const projectMonth = months.length ? monthNear(months[0], anchor, 8) : null;
    const curCell = g(c.cur).toUpperCase();
    const base = `l:${tabYear}:${ck}:${crmKey(brand)}:${projectMonth ? projectMonth.slice(0, 7) : crmKey(g(c.month))}`;
    const n = (seen.get(base) || 0) + 1; seen.set(base, n);
    out.push({
      key: n > 1 ? `${base}:${n}` : base, creatorName, brand, monthText: g(c.month), projectMonth, rate: parseMoney(g(c.rate)),
      currency: curCell.includes("CAD") && !curCell.includes("USD") ? "CAD" : curCell.includes("USD") ? "USD" : /cad/i.test(g(c.rate)) ? "CAD" : "USD",
      statusRaw: g(c.status), netTerms: parseNetTerms(g(c.net)), expectedPayment, actualPayment,
      creatorEarnings: parseMoney(g(c.ce)), houseEarnings: parseMoney(g(c.he)), notes: g(c.notes) || null,
    });
  }
  return out;
}

export type TrackerRow = {
  key: string; brand: string; monthText: string; title: string | null; projectMonth: string | null; deliverables: string | null; status: string;
  due_at: string | null; go_live_at: string | null; fee: number | null; brand_rate: number | null; notes: string | null;
};
const trackerStatus = (progress: string, stage: string) => {
  const p = progress.toLowerCase(), st = stage.toLowerCase();
  if (p.startsWith("paid")) return "paid"; if (p.startsWith("invoic")) return "invoiced"; if (p.includes("cancel") || st.includes("cancel")) return "cancelled";
  if (st.includes("submitted") || st === "completed" || st.includes("delivered") || st.includes("live")) return "delivered";
  if (st.includes("due") || st.includes("production") || st.includes("filming") || p.includes("progress")) return "in_production";
  return "confirmed";
};
/**
 * A creator's own project tracker (Brand, Month of Project, Deliverables, Stage, DUE DATE, Live Date, Project Progress,
 * Rate (USD), Rate to <creator>, Notes). Columns are found by header; a row's key is its brand + month, as written.
 */
export function parseProjectTracker(values: string[][], todayIso: string): TrackerRow[] {
  if (values.length < 2) return [];
  const hdr = values[0].map((h) => String(h ?? "").toLowerCase().trim());
  const col = (re: RegExp, fb: number) => { const i = hdr.findIndex((h) => re.test(h)); return i >= 0 ? i : fb; };
  const c = { brand: col(/^brand/, 0), month: col(/month/, 1), deliv: col(/deliverable/, 2), stage: col(/stage/, 3), due: col(/due/, 4), live: col(/^(go[\s-]?)?live\b|live date|post(ing)? date/, 5), progress: col(/progress|status/, 6), rate: col(/^rate \(|^rate$|brand rate|gross/, 7), net: col(/rate to|net|payout/, 8), notes: col(/note/, 9) };
  const out: TrackerRow[] = []; const seen = new Set<string>();
  for (const row of values.slice(1)) {
    const g = (i: number) => String(row?.[i] ?? "").trim();
    const brand = g(c.brand); if (!brand || brand.length > 80) continue;
    const monthText = g(c.month).replace(/\s+/g, " ");
    const key = `${brand}|${g(c.month)}`.toLowerCase();
    if (seen.has(key)) continue; seen.add(key);
    const liveText = g(c.live).replace(/\s+/g, " ");
    const due_at = parseSheetDate(g(c.due)), go_live_at = parseSheetDate(liveText);
    const months = monthsIn(monthText); const yr = monthText.match(/\b(20\d{2})\b/)?.[1];
    const status = trackerStatus(g(c.progress), g(c.stage));
    // a month with no year: near its own dates if it has any, and never ahead of today once the job is paid
    const projectMonth = !months.length ? (due_at || go_live_at ? (due_at || go_live_at)!.slice(0, 7) + "-01" : null)
      : yr ? ym(Number(yr), months[0]) : monthNear(months[0], due_at || go_live_at || todayIso, due_at || go_live_at ? 3 : status === "paid" ? 11 : 8);
    out.push({
      key, brand, monthText, projectMonth,
      title: monthText ? `${monthText} ${yr ? "" : projectMonth ? projectMonth.slice(0, 4) : ""}`.trim() : null,
      deliverables: g(c.deliv) || null, status, due_at, go_live_at,
      fee: parseMoney(g(c.net)), brand_rate: parseMoney(g(c.rate)),
      notes: [liveText, g(c.notes)].filter((x) => x && !/HERE\.?$/i.test(x) && !parseSheetDate(x)).join(" · ").slice(0, 400) || null,
    });
  }
  return out;
}

// ── linking rows from different trackers to one deal ──────────────────────
/** What one tracker says about a deal. `booked` is the month it was filed under in the Brand Deal Tracker, when that's where it comes from. */
export type Facet = { brand: string; month: string | null; amount: number | null; booked?: string | null };

function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) { const keep = prev[j]; prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1)); diag = keep; }
  }
  return prev[b.length];
}
const isSubsequence = (short: string, long: string) => { let i = 0; for (const ch of long) if (ch === short[i]) i++; return i === short.length; };
/**
 * The ways the same brand gets written differently from one tracker to the next, too loose to trust on their own
 * and only used once the money already agrees: an acronym ("VSP" for Vivienne Sober Paris), a squeezed name
 * ("NYS Dairy" for NY State Dairy), a one-letter slip in a short name ("Poca" for Poka Syrup).
 */
export function brandLoose(a: unknown, b: unknown): number {
  const ca = brandCore(a), cb = brandCore(b); const ka = crmKey(ca), kb = crmKey(cb);
  if (!ka || !kb) return 0;
  const words = (t: string) => stripAccents(t).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const wa = words(ca), wb = words(cb); const initials = (w: string[]) => w.map((x) => x[0]).join("");
  if ((wb.length >= 3 && ka === initials(wb)) || (wa.length >= 3 && kb === initials(wa))) return 0.8;
  const [sh, lo] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
  if (sh.length >= 6 && sh.length / lo.length >= 0.6 && sh.slice(0, 2) === lo.slice(0, 2) && isSubsequence(sh, lo)) return 0.72;
  const fa = wa[0] || "", fb = wb[0] || "";
  if ((wa.length === 1 || wb.length === 1) && fa.length >= 4 && fb.length >= 4 && fa[0] === fb[0] && Math.abs(fa.length - fb.length) <= 1 && editDistance(fa, fb) <= 1) return 0.7;
  return 0;
}

/** 1 same month, 0.55 next door, 0.4 slipped later than planned, 0.6 can't tell, -1 not the same deal. */
function monthScore(a: Facet, b: Facet): number {
  if (a.month && b.month) {
    const d = Math.abs(monthIndex(a.month) - monthIndex(b.month));
    if (d <= 1) return d === 0 ? 1 : 0.55;
    // the month a booking planned for against the month the work was really delivered or invoiced: work slips later, never earlier
    const slipped = (plan: Facet, real: Facet) => { if (!plan.booked || real.booked) return false; const late = monthIndex(real.month!) - monthIndex(plan.booked); return late >= 0 && late <= 4 && monthIndex(real.month!) > monthIndex(plan.month!); };
    return slipped(a, b) || slipped(b, a) ? 0.4 : -1;
  }
  // no project month on one side: go by when it was booked, if that much is known
  const [x, y] = a.month ? [b, a] : [a, b];
  if (x.booked && y.month) { const late = monthIndex(y.month) - monthIndex(x.booked); return late >= -1 && late <= 4 ? 0.6 : -1; }
  if (x.booked && y.booked) return Math.abs(monthIndex(x.booked) - monthIndex(y.booked)) <= 1 ? 0.6 : -1;
  return 0.6;
}
/** 1 same amount, 0.8 sales tax on one side, 0.7 the same money in the other currency, 0.45 a split payment, 0.6 can't tell, -1 different money. */
function amountScore(a: number | null, b: number | null): number {
  if (a == null || b == null) return 0.6;
  const near = (x: number, y: number) => Math.abs(x - y) <= Math.max(1, Math.max(x, y) * 0.03);
  if (near(a, b)) return 1;
  const [lo, hi] = a < b ? [a, b] : [b, a];
  if (near(lo * 1.13, hi) || near(lo * 1.05, hi) || near(lo * 1.15, hi)) return 0.8;                 // sales tax on one side
  if (hi > 0 && lo / hi >= 0.69 && lo / hi <= 0.765) return 0.7;                                     // one tracker in USD, the other in CAD
  if ([0.25, 1 / 3, 0.5, 2 / 3, 0.75].some((f) => near(hi * f, lo))) return 0.45;                   // a split payment of the same deal
  return -1;
}
/**
 * 0..1 that two tracker rows are the same deal. Different money never links; nor do months two apart, unless
 * it's a booking whose work slipped later and the money agrees exactly.
 */
export function facetScore(a: Facet, b: Facet): number {
  const as = amountScore(a.amount, b.amount); if (as < 0) return 0;
  let bs = brandSimilarity(a.brand, b.brand);
  if (bs < 0.7) { bs = as >= 1 ? brandLoose(a.brand, b.brand) : 0; if (bs < 0.7) return 0; }
  const ms = monthScore(a, b); if (ms < 0) return 0;
  if (ms === 0.4 && as < 0.8) return 0;      // slipped months need the money to agree outright (or but for tax): not a currency guess, a split, or an unknown
  return +(bs * 0.5 + ms * 0.28 + as * 0.22).toFixed(3);
}
/** Best one-to-one pairing between new rows and existing deals (same creator): highest scores are paired first. */
export function linkRows(rows: Facet[], deals: (Facet & { id: string })[], min = 0.72): Map<number, string> {
  const pairs: { r: number; d: string; s: number }[] = [];
  rows.forEach((row, r) => deals.forEach((deal) => { const s = facetScore(row, deal); if (s >= min) pairs.push({ r, d: deal.id, s }); }));
  pairs.sort((x, y) => y.s - x.s || x.r - y.r);
  const out = new Map<number, string>(); const used = new Set<string>();
  for (const p of pairs) { if (out.has(p.r) || used.has(p.d)) continue; out.set(p.r, p.d); used.add(p.d); }
  return out;
}

const same = (a: unknown, b: unknown) => (a == null && b == null) || String(a ?? "") === String(b ?? "") || (typeof a === "number" && typeof b !== "undefined" && Number(b) === a) || (typeof b === "number" && Number(a) === b);
/**
 * Three-way merge from a sheet. Only fields whose sheet value changed since the last read are written, so an edit made
 * in the app (or by another source) survives until the sheet itself is edited. On the first read, `fill` fields only fill blanks.
 */
export function mergeFromSource(prev: Record<string, unknown> | null | undefined, next: Record<string, unknown>, current: Record<string, unknown>, fill: string[] = []): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) {
    const had = prev ? prev[k] : undefined;
    if (prev && same(had, v)) continue;
    const blank = v == null || v === "";
    if (blank) { if (prev && had != null && had !== "" && same(current[k], had)) patch[k] = null; continue; }
    const cur = current[k];
    if (!prev && fill.includes(k) && cur != null && cur !== "") continue;
    if (!same(cur, v)) patch[k] = v;
  }
  return patch;
}

// ── email: offers, replies, Wise, calendar ────────────────────────────────
/** Split a plain-text email into what the sender wrote and what they quoted. */
export function unquote(text: unknown): { fresh: string; quoted: string } {
  const t = String(text ?? "").replace(/\r\n/g, "\n");
  const lines = t.split("\n");
  let cut = lines.findIndex((l, i) => /^\s*On .{6,160}(wrote|a écrit)\s*:\s*$/i.test(l) || /^-{2,}\s*(Forwarded|Original) message\s*-{2,}/i.test(l) || (/^\s*On .{6,160}$/i.test(l) && /wrote\s*:\s*$/i.test(lines[i + 1] || "")) || /^From:\s.+/i.test(l) && /^(Sent|Date):\s/i.test(lines[i + 1] || ""));
  if (cut < 0) cut = lines.findIndex((l) => /^\s*>/.test(l));
  if (cut < 0) return { fresh: t.trim(), quoted: "" };
  return { fresh: lines.slice(0, cut).join("\n").trim(), quoted: lines.slice(cut).map((l) => l.replace(/^(\s*>)+\s?/, "")).join("\n").trim() };
}

export type Offer = { brand: string; rate: number | null; currency: string; deliverables: string | null; usage: string | null; exclusivity: string | null; timeline: string | null };
const OFFER_LABELS = /^[ \t]*\*?\s*(brand|fee|rate|budget|deliverables?|usage|exclusivity|timeline|timing|term|payment(?:\s+terms)?|due|notes?)\s*\*?\s*:\s*\*?[ \t]*/gim;
/** Rootfor's OFFER email to a creator: labelled Brand / Fee / Deliverables / Usage / Exclusivity / Timeline lines. */
export function parseOffer(text: unknown): Offer | null {
  const t = String(text ?? "").replace(/\r\n/g, "\n").replace(/^(\s*>)+\s?/gm, "");
  const marks = [...t.matchAll(OFFER_LABELS)].map((m) => ({ label: m[1].toLowerCase().replace(/s$/, ""), start: m.index!, body: m.index! + m[0].length }));
  if (!marks.length) return null;
  const sec: Record<string, string> = {};
  marks.forEach((m, i) => {
    let raw = t.slice(m.body, i + 1 < marks.length ? marks[i + 1].start : t.length);
    if (i + 1 === marks.length || !/^deliverable/.test(m.label)) { const stop = raw.replace(/^\s*\n/, "").search(/\n\s*\n/); if (stop >= 0) raw = raw.replace(/^\s*\n/, "").slice(0, stop); }
    const v = raw.split("\n").map((l) => l.trim()).filter(Boolean).reduce((acc, l) => (/^[-•*·]\s+/.test(l) ? [...acc, l.replace(/^[-•*·]\s+/, "")] : acc.length ? [...acc.slice(0, -1), acc[acc.length - 1] + " " + l] : [l]), [] as string[]).join("; ");
    if (v && !sec[m.label]) sec[m.label] = v.replace(/\s+/g, " ").trim();
  });
  const brand = sec.brand, money = sec.fee || sec.rate || sec.budget;
  if (!brand || !money) return null;
  return {
    brand: brand.replace(/[.;,]+$/, "").slice(0, 80), rate: parseMoney(money), currency: /\bcad\b/i.test(money) ? "CAD" : "USD",
    deliverables: sec.deliverable?.slice(0, 600) || null, usage: sec.usage?.slice(0, 300) || null, exclusivity: sec.exclusivity?.slice(0, 300) || null,
    timeline: (sec.timeline || sec.timing)?.slice(0, 300) || null,
  };
}

/** A creator's reply to an offer: did they take it? Looks only at what they wrote, not the quoted offer. */
export function acceptanceSignal(text: unknown): "accept" | "decline" | "unclear" {
  const t = unquote(text).fresh.slice(0, 700);
  const yes = /\b(happy|excited|good|great|down|ready|glad|love)\s+to\s+(move|go|proceed)\s+(forward|ahead)|\blet'?s\s+(do|move|go|lock)\b|\bi'?m\s+(in\b|down\b|good with|so in)|\bsounds\s+(good|great|amazing|perfect|awesome)\b|\bworks\s+for\s+me\b|\b(approve[ds]?|confirm(ed)?|accept(ed)?)\b|\byes\b|\bi(?:'d| would)\s+love\s+to\b|\bmove\s+forward\s+with\b/i.test(t);
  const no = /\b(pass(ing)?\s+on|i'?ll\s+pass|going\s+to\s+pass|decline|not\s+(interested|a\s+fit|comfortable|able|feeling)|can'?t\s+(do|make|take)|won'?t\s+be\s+able|too\s+low|counter\b|ask\s+for\s+more|rather\s+not|no\s+thanks?)\b/i.test(t);
  return yes && !no ? "accept" : no && !yes ? "decline" : "unclear";
}

export type WiseMail = { type: "in"; payer: string; amount: number; currency: string; reference: string | null; transferId: string | null }
  | { type: "payout"; amount: number; currency: string; reference: string | null }
  | { type: "sent"; payee: string; amount: number; currency: string; transferId: string | null }
  | { type: "other" };
/** Wise notifications: money received from a brand, money we sent, or the creator's copy of a payout. */
export function parseWise(subject: unknown, body: unknown): WiseMail | null {
  const s = String(subject ?? ""), b = String(body ?? "").replace(/\s+/g, " ");
  if (/^money received from\b/i.test(s) || /You received [\d,.]+ [A-Z]{3} from /.test(b)) {
    const m = b.match(/You received ([\d,.]+) ([A-Z]{3}) from (.+?)\.(?:\s|\||$)/);
    const amount = parseMoney(m?.[1]); if (!m || amount == null) return { type: "other" };
    const ref = b.match(/Reference:\s*(.*?)\s*Transfer Number:\s*#?(\d+)/);
    const payer = (s.match(/^money received from\s+(.+)$/i)?.[1] || m[3]).trim();
    return { type: "in", payer, amount, currency: m[2], reference: ref?.[1]?.trim() || null, transferId: ref?.[2] || null };
  }
  if (/^you got paid by\b/i.test(s) || / has sent you [\d,.]+ [A-Z]{3}/.test(b)) {
    const m = b.match(/ has sent you ([\d,.]+) ([A-Z]{3})/);
    const amount = parseMoney(m?.[1]); if (!m || amount == null) return { type: "other" };
    const ref = b.match(/The reference is:\s*(.+?)\.(?:\s|\||$)/);
    return { type: "payout", amount, currency: m[2], reference: ref?.[1]?.trim() || null };
  }
  if (/^(your money.s been sent|transfer sent)\b/i.test(s)) {
    const m = b.match(/([\d,.]+) ([A-Z]{3}) is (?:on its way to|now in) (.+?)(?:['’]s account)?\.(?:\s|\||$)/);
    const amount = parseMoney(m?.[1]); if (!m || amount == null || /^your?\b/i.test(m[3])) return { type: "other" };
    return { type: "sent", payee: m[3].trim(), amount, currency: m[2], transferId: s.match(/#(\d+)/)?.[1] || null };
  }
  return /wise/i.test(s + b.slice(0, 80)) ? { type: "other" } : null;
}
/**
 * Which jobs one transfer to a creator settles: the job with exactly that share, or the only few that add up to it.
 * Two ways to read it means no answer, because saying someone was paid when they weren't is the worse mistake.
 */
export function settledBy<T extends { fee?: number | null }>(waiting: T[], amount: number): T[] {
  const list = waiting.filter((d) => Number(d.fee) > 0).slice(0, 14); const same = (a: number) => Math.abs(a - amount) <= 1;
  const one = list.filter((d) => same(Number(d.fee))); if (one.length) return one.length === 1 ? one : [];
  const hits: T[][] = [];
  const walk = (from: number, sum: number, got: T[]) => { if (got.length > 1 && same(sum)) hits.push(got); if (got.length < 4 && sum < amount) for (let i = from; i < list.length; i++) walk(i + 1, sum + Number(list[i].fee), [...got, list[i]]); };
  walk(0, 0, []); return hits.length === 1 ? hits[0] : [];
}

// ── time zones (no library: Intl only) ────────────────────────────────────
export function tzParts(d: Date, tz: string): { y: number; m: number; d: number; h: number; mi: number; s: number; dow: number } {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value || "0";
  return { y: +g("year"), m: +g("month"), d: +g("day"), h: +g("hour") % 24, mi: +g("minute"), s: +g("second"), dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(g("weekday")) };
}
/** The UTC instant for a wall-clock time in a zone. */
export function zonedToUtc(y: number, m: number, d: number, h: number, mi: number, s: number, tz: string): Date {
  let guess = Date.UTC(y, m - 1, d, h, mi, s);
  for (let i = 0; i < 3; i++) { const p = tzParts(new Date(guess), tz); const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s); const want = Date.UTC(y, m - 1, d, h, mi, s); if (shown === want) break; guess += want - shown; }
  return new Date(guess);
}
export function localDate(d: Date, tz: string): string { const p = tzParts(d, tz); return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; }
/** Monday 00:00 of the week containing `now`, in the zone, as a UTC instant. `weeksAgo` steps back whole weeks. */
export function weekStart(now: Date, tz: string, weeksAgo = 0): Date {
  const p = tzParts(now, tz); const back = ((p.dow + 6) % 7) + weeksAgo * 7;
  const day = new Date(Date.UTC(p.y, p.m - 1, p.d - back));
  return zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), 0, 0, 0, tz);
}
export function monthStart(now: Date, tz: string, monthsAhead = 0): Date {
  const p = tzParts(now, tz); const day = new Date(Date.UTC(p.y, p.m - 1 + monthsAhead, 1));
  return zonedToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, 1, 0, 0, 0, tz);
}
export const daysBetween = (fromIso: string, toIso: string) => Math.round((Date.parse(toIso.slice(0, 10) + "T00:00:00Z") - Date.parse(fromIso.slice(0, 10) + "T00:00:00Z")) / 864e5);
export const addDays = (isoDate: string, n: number) => new Date(Date.parse(isoDate.slice(0, 10) + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// ── calendar invitations ──────────────────────────────────────────────────
export type IcsEvent = {
  uid: string; method: string; summary: string; start: Date; end: Date | null; allDay: boolean; tzid: string | null; rrule: string | null;
  organizer: string | null; attendees: { email: string; name: string | null }[]; location: string | null; cancelled: boolean; recurrenceId: boolean;
};
function icsTime(value: string, params: string): { at: Date; allDay: boolean; tzid: string | null } | null {
  const tzid = params.match(/TZID=([^;:]+)/i)?.[1] || null;
  let m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (m) {
    const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
    if (m[7] === "Z" || !tzid) return { at: new Date(Date.UTC(y, mo - 1, d, h, mi, s)), allDay: false, tzid };
    try { return { at: zonedToUtc(y, mo, d, h, mi, s, tzid), allDay: false, tzid }; } catch { return { at: new Date(Date.UTC(y, mo - 1, d, h, mi, s)), allDay: false, tzid: null }; }
  }
  m = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  return m ? { at: new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)), allDay: true, tzid: null } : null;
}
/** The first VEVENT in an invitation. */
export function parseIcs(text: unknown): IcsEvent | null {
  const raw = String(text ?? "").replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
  const method = raw.match(/^METHOD:(.+)$/m)?.[1]?.trim().toUpperCase() || "REQUEST";
  const ev = raw.match(/BEGIN:VEVENT\n([\s\S]*?)\nEND:VEVENT/); if (!ev) return null;
  const lines = ev[1].replace(/BEGIN:VALARM[\s\S]*?END:VALARM\n?/g, "").split("\n");
  const prop = (name: string) => { const l = lines.find((x) => new RegExp(`^${name}[;:]`, "i").test(x)); if (!l) return null; const i = l.indexOf(":"); return { params: l.slice(name.length, i), value: l.slice(i + 1).trim() }; };
  const unesc = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
  const uid = prop("UID")?.value; const ds = prop("DTSTART"); if (!uid || !ds) return null;
  const start = icsTime(ds.value, ds.params); if (!start) return null;
  const de = prop("DTEND"); const end = de ? icsTime(de.value, de.params) : null;
  const who = (l: string) => { const email = (l.match(/mailto:([^\s;]+)/i)?.[1] || "").toLowerCase(); const name = l.match(/CN=("?)([^";:]+)\1/i)?.[2]?.trim() || null; return email ? { email, name: name && !name.includes("@") ? name : null } : null; };
  const attendees = lines.filter((l) => /^ATTENDEE[;:]/i.test(l)).map(who).filter(Boolean) as { email: string; name: string | null }[];
  const org = lines.find((l) => /^ORGANIZER[;:]/i.test(l));
  return {
    uid, method, summary: unesc(prop("SUMMARY")?.value || "(no title)"), start: start.at, end: end?.at || null, allDay: start.allDay, tzid: start.tzid,
    rrule: prop("RRULE")?.value || null, organizer: org ? who(org)?.email || null : null, attendees, location: prop("LOCATION")?.value ? unesc(prop("LOCATION")!.value) : null,
    cancelled: method === "CANCEL" || /^CANCELLED$/i.test(prop("STATUS")?.value || ""), recurrenceId: !!prop("RECURRENCE-ID"),
  };
}
/** Occurrences of a call inside a window. Handles the repeat rules calendar invitations actually use (daily, weekly, monthly; interval, until, count, weekdays). */
export function occurrences(start: Date, rrule: string | null | undefined, from: Date, to: Date, tz = "UTC", max = 60): Date[] {
  if (!rrule) return start >= from && start <= to ? [start] : [];
  const kv = Object.fromEntries(rrule.replace(/^RRULE:/i, "").split(";").map((p) => { const [k, v] = p.split("="); return [k.toUpperCase(), v || ""]; }));
  const freq = kv.FREQ, interval = Math.max(1, Number(kv.INTERVAL || 1)), count = kv.COUNT ? Number(kv.COUNT) : Infinity;
  const until = kv.UNTIL ? icsTime(kv.UNTIL.length === 8 ? kv.UNTIL : kv.UNTIL.replace(/Z?$/, "Z"), "")?.at.getTime() ?? Infinity : Infinity;
  if (!["DAILY", "WEEKLY", "MONTHLY"].includes(freq)) return start >= from && start <= to ? [start] : [];
  const p0 = tzParts(start, tz); const days = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  const byday = freq === "WEEKLY" && kv.BYDAY ? kv.BYDAY.split(",").map((d) => days.indexOf(d.slice(-2))).filter((d) => d >= 0).sort() : [p0.dow];
  const out: Date[] = []; let n = 0;
  for (let step = 0; step < 800 && n < count; step++) {
    const batch: Date[] = [];
    if (freq === "DAILY") batch.push(zonedToUtc(p0.y, p0.m, p0.d + step * interval, p0.h, p0.mi, p0.s, tz));
    else if (freq === "MONTHLY") batch.push(zonedToUtc(p0.y, p0.m + step * interval, p0.d, p0.h, p0.mi, p0.s, tz));
    else for (const wd of byday) batch.push(zonedToUtc(p0.y, p0.m, p0.d - p0.dow + wd + step * interval * 7, p0.h, p0.mi, p0.s, tz));
    for (const at of batch) {
      if (at.getTime() < start.getTime() - 1000) continue;
      if (at.getTime() > until || n >= count) return out;
      n++;
      if (at > to) return out;
      if (at >= from) { out.push(at); if (out.length >= max) return out; }
    }
  }
  return out;
}
/** "Invitation: Tiffany x Shutterfly | Rootfor @ Fri Dec 4, 2026 12pm - 12:30pm (PST) (Victoria Steele)" -> verb + title. */
export function parseInviteSubject(subject: unknown): { verb: string; title: string } | null {
  const m = String(subject ?? "").match(/^\s*(Invitation|Updated invitation|Accepted|Tentatively accepted|Declined|Canceled event|Cancelled event|Updated invitation with note|Invitation from Google Calendar)\s*:\s*(.+?)(?:\s+@\s+.+)?$/i);
  return m ? { verb: m[1].toLowerCase(), title: m[2].trim() } : null;
}

// ── nudges ────────────────────────────────────────────────────────────────
export type NudgeDeal = {
  id: string; brand: string; roster_creator_id: string; owner_id: string | null; stage: Stage; due_at: string | null; go_live_at: string | null;
  live_at: string | null; invoice_sent_at: string | null; net_terms: number | null; payment_due_at: string | null; brand_paid_at: string | null;
  project_month: string | null; last_activity_at: string | null; created_at: string; ledger_status: string | null; fee: number | null; accepted_at?: string | null; booked_at?: string | null; live_url?: string | null;
};
export type NudgeCreator = { id: string; name: string; manager_id: string | null; active: boolean };
export type NudgeSpec = { user_id: string; kind: string; dedupe_key: string; project_id: string | null; roster_creator_id: string | null; title: string; detail: string | null; severity: 1 | 2 | 3 };
const short = (isoDate: string) => new Date(isoDate.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** When the brand's payment is expected: the tracker's date, else the invoice date plus the terms (45 days when the terms aren't known). */
export function paymentDue(d: { payment_due_at?: string | null; invoice_sent_at?: string | null; net_terms?: number | null }): string | null {
  return d.payment_due_at || (d.invoice_sent_at ? addDays(d.invoice_sent_at, d.net_terms || 45) : null);
}

/** Everything that needs someone today. Recomputed from scratch each run; the caller opens new ones and closes the ones that no longer apply. */
export function computeNudges(input: { deals: NudgeDeal[]; creators: NudgeCreator[]; pendingApprovals: number; admins: string[]; fallbackOwner: string }, today: string): NudgeSpec[] {
  const out: NudgeSpec[] = [];
  const creators = new Map(input.creators.map((c) => [c.id, c]));
  const first = (id: string) => shortName(creators.get(id)?.name) || "Creator";
  const full = (id: string) => creators.get(id)?.name || "Creator";
  for (const d of input.deals) {
    const who = d.owner_id || creators.get(d.roster_creator_id)?.manager_id || input.fallbackOwner;
    const base = { user_id: who, project_id: d.id, roster_creator_id: d.roster_creator_id };
    const name = first(d.roster_creator_id), brand = brandCore(d.brand);
    if (d.stage === "invoiced") {
      const due = paymentDue(d);
      const late = due ? daysBetween(due, today) : /overdue|late/i.test(d.ledger_status || "") ? 1 : 0;
      if (late > 0) out.push({ ...base, kind: "payment_late", dedupe_key: `payment_late:${d.id}`, title: `${brand} is ${due ? plural(late, "day") + " late" : "overdue"} paying for ${name}`, detail: due ? `Was due ${short(due)}${d.net_terms ? `, net ${d.net_terms}` : ""}` : "Marked overdue on the payment tracker", severity: late > 14 || !due ? 3 : 2 });
    }
    if (d.stage === "paid" && d.brand_paid_at && daysBetween(d.brand_paid_at, today) >= 5)
      out.push({ ...base, kind: "payout_due", dedupe_key: `payout_due:${d.id}`, title: `${name} hasn't been paid for ${brand}`, detail: `${brand} paid on ${short(d.brand_paid_at)}`, severity: daysBetween(d.brand_paid_at, today) >= 10 ? 3 : 2 });
    if (d.stage === "booked" || d.stage === "production") {
      if (d.due_at) {
        const over = daysBetween(d.due_at, today);
        const ahead = !!d.go_live_at && d.go_live_at > today;
        if (over > 0 && over <= 60) out.push({ ...base, kind: "content_overdue", dedupe_key: `content_overdue:${d.id}`, title: `${name}'s ${brand} content was due ${short(d.due_at)}`, detail: ahead ? `${plural(over, "day")} ago, and it's meant to go live ${short(d.go_live_at!)}` : `${plural(over, "day")} ago and nothing is live yet`, severity: over > 5 && !ahead ? 3 : 2 });
        else if (over <= 0 && over >= -2) out.push({ ...base, kind: "content_due", dedupe_key: `content_due:${d.id}`, title: `${name}'s ${brand} content is due ${over === 0 ? "today" : over === -1 ? "tomorrow" : short(d.due_at)}`, detail: null, severity: 1 });
      }
    }
    if (d.stage === "live" && d.live_at && !d.invoice_sent_at && daysBetween(d.live_at, today) >= 7 && daysBetween(d.live_at, today) <= 90)
      out.push({ ...base, kind: "invoice_missing", dedupe_key: `invoice_missing:${d.id}`, title: `${brand} x ${name} ${d.live_url ? "went live" : "was finished"} ${short(d.live_at)} with no invoice yet`, detail: `${plural(daysBetween(d.live_at, today), "day")} since ${d.live_url ? "it posted" : "then"}`, severity: 2 });
    // agreed in words, but it isn't booked until the contract is signed: chase the paperwork, not the conversation.
    // That holds while it sits in negotiating, and just as much once the trackers have moved it along unsigned.
    const yes = ["negotiating", "booked", "production"].includes(d.stage) && !d.booked_at ? (d.accepted_at || "").slice(0, 10) : "";
    if (yes) {
      const waited = daysBetween(yes, today);
      if (waited >= 4 && waited <= 60) out.push({ ...base, kind: "contract_wait", dedupe_key: `contract_wait:${d.id}`, title: `${brand} x ${name} was agreed ${short(yes)} and the contract isn't signed`, detail: `${plural(waited, "day")} since the yes. It counts as booked the day it's signed`, severity: waited >= 10 ? 3 : 2 });
    } else if (d.stage === "negotiating") {
      const last = (d.last_activity_at || d.created_at || "").slice(0, 10);
      const quiet = last ? daysBetween(last, today) : 0;
      if (quiet >= 5 && quiet <= 45) out.push({ ...base, kind: "stalled", dedupe_key: `stalled:${d.id}`, title: `${brand} x ${name} has been quiet for ${plural(quiet, "day")}`, detail: "Nothing on record since " + short(last), severity: quiet >= 10 ? 2 : 1 });
    }
  }
  // a creator with nothing on the books for next month, from the 15th
  if (Number(today.slice(8, 10)) >= 15) {
    const next = monthNear((Number(today.slice(5, 7)) % 12) + 1, today, 0);
    for (const c of input.creators) {
      if (!c.active) continue;
      const has = input.deals.some((d) => d.roster_creator_id === c.id && d.stage !== "negotiating" && d.stage !== "lost" && (d.project_month === next || (d.due_at || "").slice(0, 7) === next.slice(0, 7) || (d.go_live_at || "").slice(0, 7) === next.slice(0, 7)));
      if (!has) out.push({ user_id: c.manager_id || input.fallbackOwner, kind: "no_deal", dedupe_key: `no_deal:${c.id}:${next.slice(0, 7)}`, project_id: null, roster_creator_id: c.id, title: `${full(c.id)} has nothing booked for ${monthLabel(next, true)}`, detail: null, severity: Number(today.slice(8, 10)) >= 24 ? 3 : 2 });
    }
  }
  if (input.pendingApprovals > 0) for (const a of input.admins)
    out.push({ user_id: a, kind: "approve", dedupe_key: "approve", project_id: null, roster_creator_id: null, title: `${plural(input.pendingApprovals, "item")} from the inbox ${input.pendingApprovals === 1 ? "needs" : "need"} a yes or no`, detail: null, severity: 1 });
  return out;
}

// ── what an event does to a deal ──────────────────────────────────────────
/** "accepted" and "booked" are a yes in words; "signed" is the contract coming back signed, which is what books a deal. */
export type CrmEventKind = "offer" | "accepted" | "booked" | "signed" | "dates" | "content" | "live" | "invoice" | "payment_in" | "payout" | "lost";
export type EventPayload = {
  brand?: string | null; rate?: number | null; currency?: string | null; deliverables?: string | null; usage?: string | null; exclusivity?: string | null;
  timeline?: string | null; due?: string | null; live?: string | null; live_url?: string | null; net_terms?: number | null; amount?: number | null;
  reason?: string | null; contact_name?: string | null; contact_email?: string | null; [k: string]: unknown;
};
export type DealRow = DealLike & {
  booked_at?: string | null; accepted_at?: string | null; brand_rate?: number | null; fee?: number | null; commission?: number | null; deliverables?: string | null; usage?: string | null;
  due_at?: string | null; go_live_at?: string | null; net_terms?: number | null; payment_due_at?: string | null; notes?: string | null; currency?: string | null;
  contact_name?: string | null; contact_email?: string | null; live_url?: string | null;
};
const blank = (v: unknown) => v == null || v === "";
/**
 * The fields an event writes. With no deal yet, `create` is the new deal. Money and scope from an email only fill blanks
 * (the trackers and hand edits win); dates and status moves are written, and a status never moves backwards.
 */
export function eventEffect(kind: CrmEventKind, p: EventPayload, deal: DealRow | null, o: { commissionRate: number; at: string; replace?: boolean }): { patch: Record<string, unknown>; create: Record<string, unknown> | null } {
  const day = o.at.slice(0, 10);
  const rate = p.rate != null && p.rate > 0 ? Number(p.rate) : null;
  const scope: Record<string, unknown> = {};
  if (rate != null) { scope.brand_rate = rate; scope.commission = +(rate * o.commissionRate).toFixed(2); scope.fee = +(rate * (1 - o.commissionRate)).toFixed(2); }
  if (p.currency) scope.currency = p.currency;
  if (p.deliverables) scope.deliverables = p.deliverables;
  const terms = [p.usage ? `Usage: ${p.usage}` : null, p.exclusivity ? `Exclusivity: ${p.exclusivity}` : null].filter(Boolean).join(" ");
  if (terms) scope.usage = terms;
  if (p.timeline) scope.notes = p.timeline;
  if (p.due) scope.due_at = p.due;
  if (p.live) scope.go_live_at = p.live;
  if (p.contact_name) scope.contact_name = p.contact_name;
  if (p.contact_email) scope.contact_email = p.contact_email;
  const fill = (src: Record<string, unknown>) => Object.fromEntries(Object.entries(src).filter(([k]) => blank((deal as Record<string, unknown> | null)?.[k])));
  const cur = deal ? dealStage(deal) : null;
  const behind = (s: Stage) => !deal || rank(cur) < rank(s);

  if (!deal) {
    if (kind === "offer") return { patch: {}, create: { ...scope, status: "negotiating", visible: false } };
    // a yes isn't a booking: the deal waits in negotiating, marked as agreed, until the contract is signed
    if (kind === "accepted" || kind === "booked") return { patch: {}, create: { ...scope, status: "negotiating", visible: false, accepted_at: o.at } };
    if (kind === "signed") return { patch: {}, create: { ...scope, status: "confirmed", visible: true, booked_at: o.at } };
    return { patch: {}, create: null };
  }
  const patch: Record<string, unknown> = {};
  switch (kind) {
    case "offer": Object.assign(patch, fill(scope)); break;
    case "accepted":
    case "booked":
      Object.assign(patch, fill(scope));
      if (!deal.accepted_at) patch.accepted_at = o.at;
      break;
    case "signed":
      // the contract is signed: this is the booking, dated the day it happened. A date already on the deal stays
      // (a later amendment isn't a new booking) unless a person says this is the contract that counts.
      Object.assign(patch, fill(scope));
      if (cur === "negotiating" || (cur === "lost" && !offBooks(deal))) { patch.status = "confirmed"; patch.visible = true; }
      if (!deal.booked_at || (o.replace && deal.booked_at !== o.at)) patch.booked_at = o.at;
      break;
    case "dates": if (p.due) patch.due_at = p.due; if (p.live) patch.go_live_at = p.live; break;
    case "content": if (cur === "booked") patch.status = "in_production"; break;
    case "live":
      if (!deal.live_at) patch.live_at = p.live || day;
      if (p.live_url && !deal.live_url) patch.live_url = p.live_url;
      if (behind("live")) patch.status = "delivered";
      break;
    case "invoice": {
      if (!deal.invoice_sent_at) patch.invoice_sent_at = day;
      if (p.net_terms && !deal.net_terms) patch.net_terms = p.net_terms;
      const net = Number(p.net_terms || deal.net_terms || 0);
      if (!deal.payment_due_at && net) patch.payment_due_at = addDays(String(deal.invoice_sent_at || day), net);
      if (behind("invoiced")) patch.status = "invoiced";
      break;
    }
    case "payment_in": if (!deal.brand_paid_at) patch.brand_paid_at = day; if (behind("invoiced")) patch.status = "invoiced"; break;
    case "payout": if (!deal.paid_at) patch.paid_at = day; patch.status = "paid"; break;
    case "lost": if (cur === "negotiating" || cur === "booked") { patch.status = "lost"; if (p.reason) patch.lost_reason = String(p.reason).slice(0, 200); } break;
  }
  return { patch, create: null };
}

/** Which of a creator's deals an inbox event is about: same brand, in a stage the event makes sense for, newest first. */
export function dealForEvent<T extends DealLike & { id: string; brand: string; created_at?: string | null }>(kind: CrmEventKind, brand: string, deals: T[]): T | null {
  const want: Record<CrmEventKind, Stage[]> = {
    offer: ["negotiating", "booked"], accepted: ["negotiating", "booked"], booked: ["negotiating", "booked"], signed: ["negotiating", "booked", "production", "live"], dates: ["booked", "production", "negotiating"],
    content: ["production", "booked"], live: ["production", "booked"], invoice: ["live", "production", "booked", "invoiced"], payment_in: ["invoiced", "live"],
    payout: ["paid", "invoiced", "live"], lost: ["negotiating", "booked"],
  };
  const order = want[kind];
  const c = deals.map((d) => ({ d, sim: brandSimilarity(brand, d.brand), at: order.indexOf(dealStage(d)) })).filter((x) => x.sim >= 0.7 && x.at >= 0);
  c.sort((a, b) => a.at - b.at || b.sim - a.sim || String(b.d.created_at || "").localeCompare(String(a.d.created_at || "")));
  return c[0]?.d || null;
}

// ── contracts: a deal is booked the day its contract is signed ────────────
const ESIGN_FROM = /@([a-z0-9-]+\.)*(docusign\.(net|com)|adobesign\.com|echosign\.com|hellosign\.com|dropboxsign\.com|pandadoc\.(net|com)|signnow\.com|signwell\.com|eversign\.com|rightsignature\.com|boldsign\.com|zohosign\.com)$|^esignature-noreply@google\.com$/i;
/** Mail from an e-signature service (DocuSign, Adobe Sign, Dropbox Sign, PandaDoc, Google eSignature, …). */
export const isEsignSender = (email: unknown) => ESIGN_FROM.test(String(email ?? "").trim());
/** Paperwork that gets signed but isn't a brand deal: NDAs, tax forms, a creator's own agreement with the agency. */
const NOT_A_DEAL = /\b(nda|non[- ]?disclosure|confidentiality|w-?9|w-?8(ben)?|tax form|creator agreement|management agreement|representation agreement|talent (management|representation)|compensation addendum|employment|contractor agreement|lease|rental|waiver|vendor (form|setup|onboarding))\b/i;
export const isDealPaperwork = (name: unknown) => !NOT_A_DEAL.test(String(name ?? "").replace(/[_]+/g, " "));
/**
 * What an e-signature email says happened. `done` only when every party has signed ("Completed: …", "Everyone has
 * signed …", "eSigned Document Ready: …"); reminders, requests, voids and "you signed" are not that.
 */
export function esignSignal(subject: unknown): { done: boolean; doc: string } {
  const s = cleanSubject(subject);
  const strip = (t: string) => t.replace(/^["“'\s]+|["”'\s]+$/g, "").replace(/\s*-\s*\d{1,2}\/\d{1,2}\/\d{2,4},?\s*\d{1,2}:\d{2}\s*(am|pm)?(\.pdf)?$/i, "").replace(/\.(pdf|docx?)(\s*\(\d+\))?$/i, "").replace(/\.(pdf|docx?)$/i, "").trim();
  const quoted = s.match(/["“]([^"”]{3,})["”]/)?.[1] || null;
  if (/^(reminder|voided|declined|expired|expires|signature requested|please (sign|docusign|review)|complete with docusign|action required|document review|review and sign|you signed|viewed|waiting)\b/i.test(s) || /\b(sent you|has (viewed|declined|been (voided|sent))|requests? your signature|reminder to sign)\b/i.test(s)) return { done: false, doc: strip(quoted || s) };
  const lead = s.match(/^(completed:\s*(you'?re copied on\s*)?(complete with docusign:\s*)?|esigned document ready:\s*|everyone has signed\s*|(final|fully)[- ](signed|executed)( copy)?( of)?:?\s*|document completed:?\s*)/i);
  if (lead) return { done: true, doc: strip(quoted || s.slice(lead[0].length)) };
  if (/\b(is signed and filed|has been (completed|signed by (all|everyone|both))|have all signed|completed by all)\b/i.test(s) || (quoted && /\bcompleted\b/i.test(s.replace(quoted, "")))) return { done: true, doc: strip(quoted || s.replace(/\s*(between .*)?(is signed and filed!?|has been (completed|signed by (all|everyone|both)( parties)?)).*$/i, "")) };
  return { done: false, doc: strip(quoted || s) };
}

const CONTRACT_FILE = /(contract|agreement|\bsow\b|statement[ _-]of[ _-]work|insertion[ _-]order|\bio\b|addendum|amendment|\bmsa\b|term[ _-]?sheet|deal[ _-]?memo)/i;
const NOT_CONTRACT_FILE = /(invoice|receipt|brief|media[ _-]?kit|rate[ _-]?card|deck|lookbook|guidelines|moodboard|report)/i;
/** An attachment that is a deal's contract, going by its name. */
export const isContractFile = (name: unknown) => { const n = String(name ?? "").trim().replace(/[_]+/g, " "); return /\.(pdf|docx?|pages)(\s*\(\d+\))?$/i.test(n.replace(/\s+/g, " ")) && CONTRACT_FILE.test(n) && !NOT_CONTRACT_FILE.test(n) && isDealPaperwork(n); };
const REDLINE = /(red[- ]?lin|track(ed)?[- ]changes|mark[- ]?up|\b(a few|some|our|my|minor|small|a couple( of)?|following) (edits|changes|revisions|comments|notes|tweaks|adjustments|questions)\b|\b(edits|changes|revisions|comments) (attached|below|in the doc|in red|for (your )?review)|before (we|she|he|they|i) sign|prior to sign|(can|could|would) (we|you) (change|adjust|revise|remove|update|amend|add))/i;
const EXECUTED = /(fully[- ]executed|counter[- ]?signed|executed (copy|contract|agreement|version)|signed (copy|contract|agreement|version)|attached is the signed|signed and attached|here(['’]s| is) the signed|please find the signed)/i;
/** One message of a thread, as far as contracts go: when, whose side sent it, its attachment names, how it opens. */
export type ContractMsg = { at: string; ours: boolean; files: string[]; text: string };
/**
 * The moment a contract came back signed in an email thread with a brand, or null if it hasn't yet.
 * Brands send the contract; the team sends it back signed. So: the first time our side sends a contract PDF after
 * theirs sent one, unless that message is about changes. Either side saying "fully executed" or "countersigned"
 * with the PDF attached also counts.
 */
export function contractSigned(msgs: ContractMsg[]): { at: string; file: string; how: "returned" | "executed" } | null {
  let theirs = false;
  for (const m of [...msgs].sort((a, b) => a.at.localeCompare(b.at))) {
    const files = m.files.filter(isContractFile); if (!files.length) continue;
    const pdf = files.find((f) => /\.pdf(\s*\(\d+\))?$/i.test(f.trim()));
    const head = m.text.slice(0, 600);
    if (pdf && EXECUTED.test(head) && !REDLINE.test(head)) return { at: m.at, file: pdf, how: "executed" };
    if (pdf && m.ours && theirs && !REDLINE.test(head)) return { at: m.at, file: pdf, how: "returned" };
    if (!m.ours) theirs = true;
  }
  return null;
}
const COMMON_FIRST = new Set(["the", "new", "pure", "good", "love", "club", "miss", "cafe", "shop", "team", "home", "best", "real", "true", "just", "only", "open", "free", "life", "live", "cash", "blue", "black", "white", "green", "little", "simple", "super", "studio", "house", "royal", "happy", "first", "great", "fresh", "urban", "american", "national", "united", "global"]);
/**
 * How well a brand is named somewhere in a subject, document title or file name (`fit`, 0..1), and how many letters of
 * the text spell it (`len`). Tolerates one slip in longer names ("WterWipes").
 */
function brandMatch(brand: unknown, text: unknown): { fit: number; len: number } {
  const none = { fit: 0, len: 0 };
  const k = crmKey(brandCore(brand)), t = crmKey(text);
  if (k.length < 3 || !t) return none;
  const words = () => stripAccents(String(text ?? "")).toLowerCase().split(/[^a-z0-9]+/);
  // a short name ("Quo", "UGG") has to stand as its own word, or it turns up inside other words
  if (k.length <= 4) return words().includes(k) ? { fit: 1, len: k.length } : none;
  if (t.includes(k)) return { fit: 1, len: k.length };
  if (k.length >= 6) for (const len of [k.length - 1, k.length, k.length + 1]) for (let i = 0; i + len <= t.length; i++) if (t[i] === k[0] && editDistance(t.slice(i, i + len), k) <= 1) return { fit: 0.8, len: k.length - 1 };
  // the contract may name the house and not the line: "Puma Speedcat" for the deal filed as "Puma Sportstyle"
  const first = crmKey(String(brandCore(brand)).split(/\s+/)[0]);
  if (first === k || first.length < 4 || COMMON_FIRST.has(first)) return none;
  return (first.length >= 5 ? t.includes(first) : words().includes(first)) ? { fit: 0.7, len: first.length } : none;
}
/** 0..1 that a brand is named somewhere in a subject, document title or file name. */
export const brandInText = (brand: unknown, text: unknown): number => brandMatch(brand, text).fit;
/**
 * Which of a creator's deals a signed contract could be for. The brand has to be named in the contract, and the deal
 * has to be one this signing could belong to: not posted, invoiced or paid before the contract was signed, and for
 * a month near the signing (the month before it, to three months out).
 *   same  a deal this same contract already dated: the e-signature and the PDF of one signing, or the countersigned
 *         copy arriving a few days later. Nothing new happened.
 *   open  the undated deals that fit, closest month first.
 *   pick  the one deal it is, when that's clear: `same`, or the only fit, or the fit the contract names more fully
 *         than the rest, or one two months closer than the next. Otherwise null, and a person says which.
 */
export function contractCandidates<T extends DealLike & { id: string; brand: string; booked_at?: string | null; project_month?: string | null; created_at?: string | null }>(text: string, signedAt: string, deals: T[], now: string = new Date().toISOString()): { same: T | null; open: T[]; pick: T | null } {
  const at = monthIndex(signedAt.slice(0, 7) + "-01"); const day = signedAt.slice(0, 10); const t = new Date(signedAt).getTime();
  const fresh = daysBetween(day, now.slice(0, 10)) <= 21;
  const before = addDays(day, -14);
  let same: { d: T; off: number } | null = null; const open: { d: T; fit: number; cost: number; named: number }[] = [];
  for (const d of deals) {
    if (offBooks(d)) continue;
    const { fit, len: named } = brandMatch(d.brand, text); if (fit < 0.7) continue;
    if (d.booked_at) {
      const since = t - new Date(d.booked_at).getTime();
      if (since >= -36 * 3600e3 && since <= 21 * 864e5 && (!same || Math.abs(since) < same.off)) same = { d, off: Math.abs(since) };
      continue;                                                  // dated by some other signing: that contract's deal, not this one's
    }
    const marks = [d.live_at, d.invoice_sent_at, d.brand_paid_at, d.paid_at].filter(Boolean).map((x) => String(x).slice(0, 10));
    if (marks.some((x) => x < before)) continue;
    // signed just now: a deal the trackers show as finished, with no date putting that near the signing, isn't the one
    // (an invoice sent along with the signed contract is near enough)
    if (fresh && !marks.length && !["negotiating", "booked", "production", "live"].includes(dealStage(d))) continue;
    const m = d.project_month ? monthIndex(d.project_month) : d.created_at ? monthIndex(d.created_at.slice(0, 7) + "-01") : at;
    const gap = m - at;
    if (gap < -1 || gap > 3) continue;
    // `named` is how much of the deal's name the contract spells out: "Altra SuperAge" says more than "Altra"
    open.push({ d, fit, cost: gap < 0 ? 1.5 : gap, named });
  }
  open.sort((a, b) => b.named - a.named || a.cost - b.cost || b.fit - a.fit);
  const clear = open.length === 1 || (open.length > 1 && (open[0].named - open[1].named >= 4 || (open[0].named === open[1].named && open[1].cost - open[0].cost >= 2)));
  return { same: same?.d || null, open: open.map((x) => x.d), pick: same ? same.d : clear ? open[0].d : null };
}
/** The one deal a signed contract is for, or null when nothing fits or more than one does. */
export function dealForContract<T extends DealLike & { id: string; brand: string; booked_at?: string | null; project_month?: string | null; created_at?: string | null }>(text: string, signedAt: string, deals: T[], now?: string): T | null {
  return contractCandidates(text, signedAt, deals, now).pick;
}

// ── formatting shared by the app and the pushes ───────────────────────────
export function money(n: number | null | undefined, currency = "USD", cents = false): string {
  if (n == null || !isFinite(Number(n))) return "";
  const v = Number(n);
  const s = v.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  return `${({ CAD: "CA$", EUR: "€", GBP: "£", AUD: "A$" } as Record<string, string>)[currency] || "$"}${s}`;
}
