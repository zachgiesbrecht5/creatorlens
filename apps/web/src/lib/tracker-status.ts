// What the outreach tracker says about one brand. Pure: rows in, a status out.

export type TrackerStatus = { state: "clean" | "recent" | "old" | "excluded"; label: string; detail?: string; days?: number; by?: string | null; creator?: string | null; status?: string | null; /** They have answered a pitch before. */ replied?: boolean };
export interface TrackerRow { brand_key: string | null; domain: string | null; tab: string; date_sent: string | null; /** The last follow-up. The CRM's sheet sync writes it down; until that is live it is missing or empty. */ last_touch?: string | null; sent_by: string | null; creator: string | null; status: string | null }

export const brandKey = (s: string) => String(s || "").toLowerCase().replace(/\b(the|inc|llc|ltd|co|corp|company)\b/g, "").replace(/[^a-z0-9]/g, "");
export const siteDomain = (w: string | null | undefined) => (w ? String(w).replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").toLowerCase() : null);

const said = (r: TrackerRow) => String(r.status || "");
const REPLIED = /\binterested\b|\bresponded\b/i;
const STOP = /\binbound\b|\bexclude\b|\bdo not\b|\breplied\b|\bdef not\b/i;
/** When they last heard from us: the first email, or a later follow-up. */
const heard = (r: TrackerRow) => (r.last_touch && r.last_touch > String(r.date_sent || "") ? r.last_touch : r.date_sent);
const ago = (days: number) => (days <= 90 ? `${days}d ago` : `${Math.round(days / 30)}mo ago`);
/** An exclusion row's own verdict. The two tabs keep it in different columns, so the sync files it under status on one and under sender on the other. */
const verdict = (r: TrackerRow): "closed" | "cleared" | "none" => { const t = `${r.status || ""} | ${r.sent_by || ""}`; return /\bexclude\b/i.test(t) ? "closed" : /\bfair\s*game\b/i.test(t) ? "cleared" : "none"; };

/** `mine` holds every tracker row for this brand, from the outreach log and the exclusion tabs. */
export function statusFrom(mine: TrackerRow[], today = Date.now()): TrackerStatus {
  if (!mine.length) return { state: "clean", label: "not contacted" };
  const out = mine.filter((r) => r.tab === "exclude"), sent = mine.filter((r) => r.tab !== "exclude");
  // Being on an exclusion tab is not the verdict; the verdict is. FAIR GAME means they went quiet and another contact is
  // fine. A brand stays closed when any row says EXCLUDE, or when no row gives a verdict at all.
  const listed = out.length > 0 && (out.some((r) => verdict(r) === "closed") || !out.some((r) => verdict(r) === "cleared"));
  const stopped = sent.find((r) => STOP.test(said(r)));
  if (listed || stopped) { const r = stopped || out[0]; return { state: "excluded", label: "do not contact", detail: listed ? "on the exclusion list" : said(r), by: stopped ? r.sent_by : null, creator: stopped ? r.creator : null }; }
  const replied = sent.some((r) => REPLIED.test(said(r))), cleared = out.length > 0;
  const latest = sent.filter(heard).sort((a, b) => String(heard(b)).localeCompare(String(heard(a))))[0];
  if (!latest) return cleared ? { state: "old", label: "fair game, try another contact", detail: "Marked FAIR GAME in the tracker: no answer before" } : { state: "old", label: "in tracker" };
  const days = Math.max(0, Math.floor((today - new Date(heard(latest)!).getTime()) / 864e5));
  const detail = [latest.sent_by, latest.creator ? `for ${latest.creator}` : null, latest.status, cleared ? "marked FAIR GAME" : null].filter(Boolean).join(" · ");
  return { state: days <= 90 ? "recent" : "old", label: `${replied ? "replied, last " : ""}pitched ${ago(days)}`, detail, days, by: latest.sent_by, creator: latest.creator, status: latest.status, ...(replied ? { replied: true } : {}) };
}
