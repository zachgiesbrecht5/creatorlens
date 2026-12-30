// What a scan actually read. A print is only as complete as its scan, so every scan records how many posts
// it read, how far back they go and why it stopped, and every screen says the same sentence about it.

export type StopReason =
  | "end"           // read everything the account has
  | "window"        // read everything inside the date window that was asked for
  | "post_limit"    // stopped at the number of posts a scan is allowed to read; older posts exist
  | "quick"         // a short background scan, limited on purpose
  | "unknown";      // stored before coverage was recorded

export interface Coverage {
  platform: "youtube" | "instagram";
  /** Which detector read the text. */
  detector: "v1" | "v2";
  read: number;
  /** Posts the account says it has, when the platform reports it. */
  total: number | null;
  oldest: string | null;
  newest: string | null;
  stopped: StopReason;
  window_days: number | null;
  /** Evidence sources read: "text", plus "instagram_label" or "youtube_flag" when the platform's own disclosure was read too. */
  sources: string[];
  at: string;
}

export const IG_FULL = 250, IG_QUICK = 120, YT_QUICK = 150, YT_FULL_DAYS = 730, YT_QUICK_DAYS = 365, YT_PAGE_LIMIT = 5000;
const QUICK_SOURCES = new Set(["neighborhood", "discover", "scout"]);

/** Coverage for a scan stored before it was recorded, from the job row: post count, source and date. */
export function coverageFromJob(job: { platform: string; items_checked?: number | null; source?: string | null; finished_at?: string | null }): Coverage | null {
  if (job.items_checked == null) return null;
  const ig = job.platform === "instagram", read = job.items_checked;
  const quick = QUICK_SOURCES.has(String(job.source || "")) && !(ig && job.source === "scout");       // a Scout job only shortens the YouTube scan
  const limit = ig ? (quick ? IG_QUICK : IG_FULL) : quick ? YT_QUICK : YT_PAGE_LIMIT;
  // Fewer posts than the limit does not prove the account ends there: limits were lower once, and a page can come back empty.
  const stopped: StopReason = read >= limit ? (quick ? "quick" : "post_limit") : quick && !ig ? "quick" : ig ? "unknown" : "window";
  return { platform: ig ? "instagram" : "youtube", detector: "v1", read, total: null, oldest: null, newest: null, stopped, window_days: ig ? null : quick ? YT_QUICK_DAYS : YT_FULL_DAYS, sources: ["text"], at: job.finished_at || "" };
}

/** Did the scan reach the first post? Instagram says how many posts an account has; without that, or with fewer than nine in ten of them read, nobody knows. */
export function reachedAll(read: number, total: number | null | undefined): boolean { return !!total && read >= Math.floor(total * 0.9); }

/** True only when nothing older was left unread inside what the scan set out to cover. */
export const isComplete = (c: Coverage | null | undefined): boolean => !!c && (c.stopped === "end" || c.stopped === "window") && c.read > 0;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthYear = (iso: string | null) => { const d = iso ? new Date(iso) : null; return d && !isNaN(d.getTime()) ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : ""; };
const count = (n: number) => n.toLocaleString("en-US");

export interface CoverageLine {
  /** "Read the latest 250 posts, back to Mar 2025. Older posts were not read." */
  text: string;
  /** "Latest 250 posts" */
  short: string;
  complete: boolean;
  /** What to say when no deals were found: never "none" when posts were left unread. */
  empty: string;
}

/** The one sentence every screen, PDF and export uses. */
export function coverageLine(c: Coverage | null | undefined): CoverageLine {
  if (!c) return { text: "How many posts this print read was not recorded. Print it again to see.", short: "Coverage not recorded", complete: false, empty: "No deals found in the posts that were read. How many were read was not recorded." };
  const noun = c.platform === "youtube" ? "video" : "post", n = `${count(c.read)} ${noun}${c.read === 1 ? "" : "s"}`, back = monthYear(c.oldest);
  if (c.read === 0) return { text: `No ${noun}s could be read, so this print is empty, not clean.`, short: `No ${noun}s read`, complete: false, empty: `No ${noun}s could be read. This does not mean there are no deals.` };
  if (c.stopped === "end") return { text: `Read all ${n}${back ? `, back to ${back}` : ""}.`, short: `All ${n}`, complete: true, empty: `No deals found in all ${n}.` };
  if (c.stopped === "window") { const w = c.window_days && c.window_days % 365 === 0 ? `${(c.window_days / 365) * 12} months` : `${c.window_days} days`; return { text: `Read all ${n} from the last ${w}. Anything older was not read.`, short: `All ${n}, last ${w}`, complete: true, empty: `No deals found in the ${n} from the last ${w}.` }; }
  if (c.stopped === "unknown" && c.total && c.total > c.read) return { text: `Read ${count(c.read)} of the ${count(c.total)} ${noun}s this account has${back ? `, back to ${back}` : ""}.`, short: `${count(c.read)} of ${count(c.total)} ${noun}s`, complete: false, empty: `No deals found in the ${count(c.read)} ${noun}s that were read, of ${count(c.total)}.` };
  if (c.stopped === "unknown") return { text: `Read ${n}. Whether older ones exist was not recorded.`, short: n, complete: false, empty: `No deals found in the ${n} that were read.` };
  const quick = c.stopped === "quick" ? "Quick scan: read" : "Read";
  return { text: `${quick} the latest ${n}${back ? `, back to ${back}` : ""}. Older ${noun}s were not read.`, short: `Latest ${n}`, complete: false, empty: `No deals found in the latest ${n}. Older ${noun}s were not read.` };
}
