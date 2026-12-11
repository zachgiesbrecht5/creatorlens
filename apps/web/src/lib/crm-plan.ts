// The 2027 plan: the numbers it aims at, the daily scorecard, the shape of a working day.
// Plain data, safe for client components. Targets can be changed in orgs.crm.plan; these are the defaults.

export type PlanSettings = {
  year: number;
  /** bookings the year aims at, USD */
  targetUsd: number;
  /** what the booking run rate was when the plan was written, USD a year */
  baseUsd: number;
  /** open negotiations worth this much keep a month on target (about a third closes, by value) */
  pipelineUsd: number;
  /** one more deal of this size a month, for each quieter creator */
  quietDealUsd: number;
  /** the creators getting extra attention; empty means the five with the least booked over the last year */
  quiet: string[];
  bridge: { label: string; usd: number }[];
};

export function planSettings(s: Record<string, any> | undefined): PlanSettings {
  const p = (s?.plan || {}) as Record<string, any>;
  const n = (v: unknown, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
  const year = Math.round(n(p.year, 2027)), targetUsd = n(p.target_usd, 2_000_000), baseUsd = n(p.base_usd, 1_442_934);
  const fixed = [
    { label: "Repeat brand partnerships", usd: 200_000 },
    { label: "Five quieter creators", usd: 150_000 },
    { label: "Larger packages and usage rights", usd: 125_000 },
  ];
  const rest = Math.max(0, targetUsd - baseUsd - fixed.reduce((t, b) => t + b.usd, 0));
  return {
    year, targetUsd, baseUsd, pipelineUsd: n(p.pipeline_usd, 500_000), quietDealUsd: n(p.quiet_deal_usd, 2_500),
    quiet: Array.isArray(p.quiet) ? (p.quiet as unknown[]).map(String).slice(0, 5) : [],
    bridge: Array.isArray(p.bridge) && p.bridge.length ? p.bridge : [...fixed, { label: "New strategic brand relationships", usd: rest }],
  };
}

/** The daily scorecard. `goal` is the day's number; a line with goal 1 is a tick box. */
export const SCORE_ITEMS = [
  { key: "pitch", label: "Pitch new brands", goal: 10, hint: "Personal pitches with a specific creator and campaign angle" },
  { key: "reconnect", label: "Reconnect with past brand contacts", goal: 5, hint: "Repeat partnerships and upcoming activations" },
  { key: "followup", label: "Follow up on open pitches", goal: 10, hint: "Don't let a pitch die because nobody answered" },
  { key: "negotiate", label: "Move negotiations forward", goal: 3, hint: "Toward an offer, an agreement or a signature" },
  { key: "quiet", label: "Make openings for quieter creators", goal: 2, hint: "Dedicated attention for the creators booking least" },
  { key: "research", label: "Research upcoming campaigns", goal: 3, hint: "Launches, seasonal activations, agency casting" },
  { key: "pipeline", label: "Update the pipeline", goal: 1, hint: "Deal values, next steps, follow-up dates" },
] as const;
export type ScoreKey = (typeof SCORE_ITEMS)[number]["key"];
export const SCORE_KEYS = SCORE_ITEMS.map((i) => i.key) as string[];
/** the week's activity targets the Friday review checks */
export const WEEK_GOALS = { pitch: 50, reconnect: 25, followup: 50 } as const;

/** What each weekday leans toward. The daily outreach happens whatever the day. */
export const DAY_FOCUS: Record<number, string> = {
  1: "Agency contacts, pipeline review, the week's booking target",
  2: "Direct-to-brand outreach",
  3: "Past clients and repeat partnerships",
  4: "Quieter creators and new brand categories",
  5: "Negotiations, closing, planning ahead",
};

/** The working day, in the CRM's time zone. `sell` marks the protected new-business blocks. */
export const DAY_PLAN = [
  { from: "07:00", to: "08:00", what: "Urgent email and campaign management" },
  { from: "08:00", to: "09:30", what: "Brand research and outbound pitching", sell: true },
  { from: "09:30", to: "10:30", what: "Past clients and renewals", sell: true },
  { from: "10:30", to: "11:30", what: "Negotiations and open offers" },
  { from: "11:30", to: "12:30", what: "Lunch" },
  { from: "12:30", to: "14:00", what: "Creator strategy, calls, campaigns" },
  { from: "14:00", to: "15:00", what: "New opportunities and follow-ups" },
  { from: "15:00", to: "16:00", what: "Agreements, approvals, planning" },
  { from: "16:00", to: "16:15", what: "Pipeline review, tomorrow's priorities" },
] as const;

export const KEEP_LABEL: Record<string, string> = { yes: "Working", watch: "Watch", no: "Not working" };

export type Review = { brands?: number | null; points?: string; rates?: string; outreach?: number | null; quarter_usd?: number | null; keep?: "yes" | "watch" | "no" | ""; reviewed_at?: string | null; reviewed_by?: string | null };
