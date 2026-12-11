// Server side of the 2027 plan: what's booked against each target, the open pipeline, the scorecards.
import { supabaseAdmin } from "@/lib/supabase";
import { dealStage, weekStart, localDate, addDays, tzParts } from "@creatorlens/engine";
import { bookedMonthOf, bookedDay, inBoth, type BookedLine, type CrmUser } from "@/lib/crm";
import type { CreatorLite } from "@/lib/crm-format";
import { planSettings, type PlanSettings } from "@/lib/crm-plan";

/** "2027-01" .. "2027-03" for the quarter holding the month */
export const quarterMonths = (month: string): string[] => { const y = month.slice(0, 4), q = Math.floor((Number(month.slice(5, 7)) - 1) / 3); return [1, 2, 3].map((i) => `${y}-${String(q * 3 + i).padStart(2, "0")}`); };
export const quarterLabel = (month: string) => `Q${Math.floor((Number(month.slice(5, 7)) - 1) / 3) + 1}`;
const monthsBack = (month: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2 - i, 1)).toISOString().slice(0, 7));

/** The creators getting extra attention: the owners' pick, or the five active ones with the least booked over the last twelve months. */
export function quietFive(plan: PlanSettings, creators: CreatorLite[], booked: BookedLine[], me: CrmUser, fx: number): CreatorLite[] {
  const active = creators.filter((c) => c.active);
  if (plan.quiet.length) return plan.quiet.map((id) => creators.find((c) => c.id === id)).filter(Boolean) as CreatorLite[];
  const year = new Set(monthsBack(me.today.slice(0, 7), 12));
  const total = (id: string) => inBoth(booked.filter((b) => b.creatorId === id && year.has(bookedMonthOf(b, me) || "")).map((b) => ({ amount: b.rate, currency: b.currency })), fx).usd;
  return active.map((c) => ({ c, t: total(c.id) })).sort((a, b) => a.t - b.t || a.c.name.localeCompare(b.c.name)).slice(0, 5).map((x) => x.c);
}

export type PlanNumbers = {
  plan: PlanSettings; started: boolean;
  week: number; month: number; quarter: number; year: number;
  /** what the year should have booked by today, at an even pace */
  pace: number;
  /** average of the last three full months, times twelve: everyone, and only the creators on the roster today */
  runRate: number; runRateRoster: number;
  pipeline: { usd: number; n: number };
  commissionWeekCad: number; commissionMonthCad: number;
};

export async function planNumbers(me: CrmUser, booked: BookedLine[], fx: number, active?: Set<string>): Promise<PlanNumbers> {
  const plan = planSettings(me.settings);
  const usd = (l: BookedLine[]) => inBoth(l.map((b) => ({ amount: b.rate, currency: b.currency })), fx).usd;
  const month = me.today.slice(0, 7); const q = new Set(quarterMonths(month));
  const ws = weekStart(new Date(), me.tz), we = new Date(ws.getTime() + 7 * 864e5);
  const inWeek = booked.filter((b) => { const at = bookedDay(b, me); return !!at && new Date(at) >= ws && new Date(at) < we; });
  const inMonth = booked.filter((b) => bookedMonthOf(b, me) === month);
  const inYear = booked.filter((b) => (bookedMonthOf(b, me) || "").startsWith(String(plan.year)));
  const last3 = new Set(monthsBack(month, 3));
  const started = Number(me.today.slice(0, 4)) >= plan.year;
  const jan1 = Date.UTC(plan.year, 0, 1), dec31 = Date.UTC(plan.year + 1, 0, 1);
  const share = started ? Math.min(1, (Date.parse(me.today + "T12:00:00Z") - jan1) / (dec31 - jan1)) : 0;
  // Rootfor's share of a deal: what the trackers say it is, or the usual rate of the deal's value
  const rate = Number(me.settings.commission_rate ?? 0.2);
  const cut = (l: BookedLine[]) => inBoth(l.map((b) => ({ amount: b.commission ?? (b.rate != null ? b.rate * rate : null), currency: b.currency })), fx).cad;

  // what's being negotiated now, and has moved in the last 45 days
  const sb = supabaseAdmin(); const since = addDays(me.today, -45);
  const { data: neg } = await sb.from("projects").select("brand_rate,currency,status,booked_at,accepted_at,live_at,invoice_sent_at,brand_paid_at,paid_at,ledger_status,lost_reason,last_activity_at,created_at").eq("org_id", me.orgId).eq("status", "negotiating").not("brand_rate", "is", null).limit(1000);
  const open = (neg || []).filter((d) => dealStage(d as any) === "negotiating" && !/^merged\b/i.test(d.lost_reason || "") && String(d.last_activity_at || d.created_at).slice(0, 10) >= since);
  return {
    plan, started,
    week: usd(inWeek), month: usd(inMonth), quarter: usd(booked.filter((b) => q.has(bookedMonthOf(b, me) || ""))), year: started ? usd(inYear) : 0,
    pace: plan.targetUsd * share, runRate: Math.round((usd(booked.filter((b) => last3.has(bookedMonthOf(b, me) || ""))) / 3) * 12),
    runRateRoster: Math.round((usd(booked.filter((b) => last3.has(bookedMonthOf(b, me) || "") && (!active || active.has(b.creatorId)))) / 3) * 12),
    pipeline: { usd: inBoth(open.map((d) => ({ amount: Number(d.brand_rate), currency: d.currency || "USD" })), fx).usd, n: open.length },
    commissionWeekCad: cut(inWeek), commissionMonthCad: cut(inMonth),
  };
}

/** This working week's scorecards: the viewer's own, and everyone's totals for owners. */
export async function loadScores(me: CrmUser): Promise<{ days: { date: string; label: string; future: boolean; counts: Record<string, number> }[]; mine: Record<string, number>; team: Record<string, number> | null }> {
  const ws = localDate(weekStart(new Date(), me.tz), me.tz); const we = addDays(ws, 6);
  let q = supabaseAdmin().from("crm_daily").select("user_id,day,counts").eq("org_id", me.orgId).gte("day", ws).lte("day", we);
  if (!me.admin) q = q.eq("user_id", me.id);
  const { data } = await q;
  const add = (t: Record<string, number>, c: Record<string, number>) => { for (const [k, v] of Object.entries(c || {})) t[k] = (t[k] || 0) + (Number(v) || 0); return t; };
  const mineRows = (data || []).filter((r) => r.user_id === me.id);
  const labels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  // weekends show only once something has been filed for them
  const days = labels.map((label, i) => { const date = addDays(ws, i); return { date, label, future: date > me.today, counts: (mineRows.find((r) => String(r.day).slice(0, 10) === date)?.counts || {}) as Record<string, number> }; })
    .filter((d, i) => i < 5 || Object.keys(d.counts).length || d.date === me.today);
  return { days, mine: mineRows.reduce((t, r) => add(t, r.counts as any), {} as Record<string, number>), team: me.admin ? (data || []).reduce((t, r) => add(t, r.counts as any), {} as Record<string, number>) : null };
}

/** Minutes past midnight and weekday (1 Monday .. 7 Sunday) in the CRM's zone. */
export function clock(me: CrmUser): { min: number; dow: number } {
  const p = tzParts(new Date(), me.tz); return { min: p.h * 60 + p.mi, dow: ((p.dow + 6) % 7) + 1 };
}
