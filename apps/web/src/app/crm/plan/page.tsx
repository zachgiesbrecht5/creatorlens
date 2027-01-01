import Link from "next/link";
import { redirect } from "next/navigation";
import { crmUser, loadCrm, loadBooked, bookedMonthOf, bookedDay, usdCad, inBoth } from "@/lib/crm";
import { WHITE, money, moneyShort, monthName } from "@/lib/crm-format";
import { CrmTop, Face } from "@/components/crm/bits";
import { Scorecard } from "@/components/crm/Scorecard";
import { Arc, Key } from "@/components/crm/Pearls";
import { GoalBeads } from "@/components/crm/GoalBeads";
import { QuietPick } from "@/components/crm/PlanEdit";
import { Booked } from "@/components/crm/Standings";
import { DAY_FOCUS, DAY_PLAN, WEEK_GOALS, type Review } from "@/lib/crm-plan";
import { planNumbers, loadScores, quietFive, quarterMonths, quarterLabel, clock } from "@/lib/crm-plan-data";
import { supabaseAdmin } from "@/lib/supabase";

export const metadata = { title: "Plan | Sponsorprint" };

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const clockText = (t: string) => { const h = Number(t.slice(0, 2)), m = t.slice(3, 5); return `${((h + 11) % 12) + 1}:${m}`; };

/** A target and how far along it is: one arc, one number. */
function Goal({ label, got, of }: { label: string; got: number; of: number }) {
  const p = pct(got, of);
  return (
    <div className="goal goal-arc" data-hit={p >= 100 ? "" : undefined}>
      <Arc share={got / Math.max(1, of)} label={`${p}% of ${money(of)}`}>{p}%</Arc>
      <div><span className="goal-l">{label}</span><b className="num">{money(got)}</b><span className="goal-of">of {money(of)}</span></div>
    </div>
  );
}

// The year's plan, kept to what moves it: the targets and how far along each is, today's scorecard,
// the Friday numbers, and the five creators who need more of the team's time.
export default async function PlanPage() {
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me);
  const fx = usdCad(me).rate;
  const [booked, scores] = await Promise.all([loadBooked(me, data.creators), loadScores(me)]);
  const n = await planNumbers(me, booked, fx, new Set(data.creators.filter((c) => c.active).map((c) => c.id)));
  const { plan } = n; const t = plan.targetUsd;
  const month = me.today.slice(0, 7); const qm = quarterMonths(month);
  const { min, dow } = clock(me);
  const now = DAY_PLAN.find((b) => min >= toMin(b.from) && min < toMin(b.to));

  // the quieter five: this month and this quarter, against one more deal a month each
  const five = quietFive(plan, data.creators, booked, me, fx);
  const { data: reviews } = five.length ? await supabaseAdmin().from("roster_creators").select("id,crm_review").in("id", five.map((c) => c.id)) : { data: [] as { id: string; crm_review: Review }[] };
  const review = new Map((reviews || []).map((r) => [r.id, (r.crm_review || {}) as Review]));
  const usdOf = (id: string, months: string[]) => { const l = booked.filter((b) => b.creatorId === id && months.includes(bookedMonthOf(b, me) || "")); return { n: l.length, usd: inBoth(l.map((b) => ({ amount: b.rate, currency: b.currency })), fx).usd }; };
  const visible = (id: string) => me.admin || data.creators.find((c) => c.id === id)?.managerId === me.id;

  const weekT = t / 52, monthT = t / 12, quarterT = t / 4;
  const commissionMonthT = monthT * Number(me.settings.commission_rate ?? 0.2) * fx;
  const behind = n.started ? n.pace - n.year : 0;
  // the gap is measured from today's roster: former creators' bookings won't repeat
  const gap = Math.max(0, Math.round((t - n.runRateRoster) / 12));
  const formerShare = n.runRate - n.runRateRoster;
  // the month's bookings, company-wide, so everyone on the team sees what's coming in
  const monthLines = booked.filter((b) => bookedMonthOf(b, me) === month).sort((a, b) => (b.rate || 0) - (a.rate || 0))
    .map((b) => ({ id: b.id, what: `${b.brand} x ${b.creatorFirst}`, amount: money(b.rate, b.currency), href: b.mine ? `/crm?deal=${b.id}` : null }));
  // the year so far, a pearl at a time, oldest first
  const pearl = new Map(data.people.map((p) => [p.id, p.c])); const inYear = n.started ? booked.filter((b) => (bookedMonthOf(b, me) || "").startsWith(String(plan.year))) : [];
  const yearDeals = inYear.slice().sort((a, b) => String(bookedDay(a, me) || `${bookedMonthOf(a, me)}-28`).localeCompare(String(bookedDay(b, me) || `${bookedMonthOf(b, me)}-28`)))
    .map((b) => ({ id: b.id, usd: inBoth([{ amount: b.rate, currency: b.currency }], fx).usd, c: pearl.get(b.ownerId || "") ?? WHITE, what: `${b.brand} x ${b.creatorFirst}${b.rate ? `, ${money(b.rate, b.currency)}` : ""}` })).filter((d) => d.usd > 0);
  const yearBy = data.people.map((p) => ({ name: p.first, c: p.c, n: inYear.filter((b) => b.ownerId === p.id).length })).filter((p) => p.n);
  const bridgeTop = Math.max(...plan.bridge.map((b) => b.usd), 1);

  return (
    <>
      <CrmTop tab="plan" status={data.status} title={<>The {plan.year} <em>plan</em></>} />

      <section className="sec year-goal">
        <GoalBeads text={moneyShort(t).replace(".0", "")} target={t} deals={yearDeals} />
        <div className="year-say">
          <b className="num">{money(n.year)}</b>
          <p>{n.started ? `booked, ${pct(n.year, t)}% of the way` : "The year starts January 1"}</p>
          <p className="year-pace" data-tone={!n.started || !yearDeals.length ? undefined : behind > 0 ? "behind" : "ahead"}>
            {n.started
              ? !yearDeals.length ? "Every pearl is waiting for its deal." : behind > 0 ? `${money(behind)} behind pace` : `${money(-behind)} ahead of pace`
              : `Booking at ${money(n.runRate)} a year${formerShare > 0 ? `, ${money(n.runRateRoster)} from today's roster` : ""}. ${gap ? `${money(gap)} more a month gets there.` : "That gets there."}`}
          </p>
          <Key people={yearBy} />
        </div>
      </section>
      <div className="goals">
        <Goal label="This week" got={n.week} of={weekT} />
        <Goal label={monthName(me.today, true)} got={n.month} of={monthT} />
        <Goal label={`${quarterLabel(month)} ${month.slice(0, 4)}`} got={n.quarter} of={quarterT} />
      </div>
      <div className="plan-booked"><Booked title={`All ${monthLines.length} booked in ${monthName(me.today, true)}`} lines={monthLines} /></div>

      <div className="plan-grid">
        <section className="sec">
          <div className="sec-head">
            <h2>Today</h2>
            {DAY_FOCUS[dow] && <span className="count">{DAY_FOCUS[dow]}</span>}
          </div>
          <Scorecard days={scores.days} today={me.today} />
        </section>

        <aside className="sec plan-side">
          <div>
            <div className="sec-head"><h2>The day</h2></div>
            <ol className="dayplan">
              {DAY_PLAN.map((b) => (
                <li key={b.from} data-now={b === now ? "" : undefined} data-sell={"sell" in b && b.sell ? "" : undefined}>
                  <time>{clockText(b.from)}</time><span>{b.what}</span>
                </li>
              ))}
            </ol>
            <p className="foot">Rose blocks are new business only.</p>
          </div>
        </aside>
      </div>

      <section className="sec">
        <div className="sec-head"><h2>This week</h2><span className="count">What Friday's review looks at</span></div>
        <div className="wk-pair">
        <table className="mtable wk">
          <thead><tr><th scope="col"><span className="sr-only">Measure</span></th><th scope="col">Now</th><th scope="col">Target</th><th scope="col"><span className="sr-only">Share</span></th></tr></thead>
          <tbody>
            <tr><th scope="row">Booked</th><td className="num">{money(n.week)}</td><td>{money(weekT)}</td><td className="wk-p">{pct(n.week, weekT)}%</td></tr>
            <tr><th scope="row">Open pipeline</th><td className="num">{money(n.pipeline.usd)}</td><td>{money(plan.pipelineUsd)}</td><td className="wk-p">{(n.pipeline.usd / monthT).toFixed(1)}× a month</td></tr>
            <tr><th scope="row">Commission, month</th><td className="num">{money(n.commissionMonthCad, "CAD")}</td><td>{money(commissionMonthT, "CAD")}</td><td className="wk-p">{pct(n.commissionMonthCad, commissionMonthT)}%</td></tr>
          </tbody>
        </table>
        <table className="mtable wk">
          <thead><tr><th scope="col"><span className="sr-only">Activity</span></th><th scope="col">You</th>{scores.team && <th scope="col">Team</th>}<th scope="col">Target</th></tr></thead>
          <tbody>
            {([["pitch", "New pitches"], ["reconnect", "Past clients"], ["followup", "Follow-ups"]] as const).map(([k, label]) => (
              <tr key={k}><th scope="row">{label}</th><td className="num">{scores.mine[k] || 0}</td>{scores.team && <td className="num">{scores.team[k] || 0}</td>}<td>{WEEK_GOALS[k]}</td></tr>
            ))}
          </tbody>
        </table>
        </div>
        <p className="foot">Bookings count from the Brand Deal Tracker or the contract's signing date. Pipeline is deals in negotiation that moved in the last 45 days. Activity comes from the scorecards.</p>
      </section>

      <section className="sec">
        <div className="sec-head">
          <h2>Quieter creators</h2>
          <span className="count">One more {money(plan.quietDealUsd)} deal a month each</span>
          {me.admin && <div className="tools"><QuietPick creators={data.creators.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name }))} picked={plan.quiet} /></div>}
        </div>
        <div className="quiet">
          <div className="crow crow-head quiet-row"><span>Creator</span><span className="r">{monthName(me.today, true)}</span><span className="r">{quarterLabel(month)}</span><span className="hide-s">Review</span></div>
          {five.map((c) => {
            const m = usdOf(c.id, [month]), q = usdOf(c.id, qm); const r = review.get(c.id) || {};
            const goal = r.quarter_usd || plan.quietDealUsd * 3;
            const due = !r.reviewed_at || Date.now() - new Date(r.reviewed_at).getTime() > 90 * 864e5;
            const cells = (
              <>
                <span className="who"><Face src={c.avatar} name={c.name} /><b>{c.name}</b></span>
                <span className="r num" data-tone={!m.n ? "late" : undefined}>{m.n ? `${m.n} · ${money(m.usd)}` : "None yet"}</span>
                <span className="r"><span className="num">{money(q.usd)}</span> <span className="muted">of {money(goal)}</span></span>
                <span className="hide-s">{due ? <span className="tag" data-tone="soon">Due</span> : <span className="tag">{new Date(r.reviewed_at!).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>}</span>
              </>
            );
            return visible(c.id) ? <Link key={c.id} className="crow quiet-row" href={`/crm/creators/${c.id}`}>{cells}</Link> : <div key={c.id} className="crow quiet-row">{cells}</div>;
          })}
        </div>
        {!plan.quiet.length && <p className="foot">The five active creators with the least booked over the last twelve months.</p>}
      </section>

      <details className="fold plan-bridge">
        <summary>Where the extra {money(t - plan.baseUsd)} comes from</summary>
        <table className="mtable">
          <tbody>
            {plan.bridge.map((b) => (
              <tr key={b.label}><th scope="row">{b.label}</th><td className="mtable-bar"><div><i style={{ width: `${(b.usd / bridgeTop) * 100}%` }} /></div></td><td className="num">{money(b.usd)}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="foot">On top of the {money(plan.baseUsd)} run rate the plan started from.</p>
      </details>
    </>
  );
}
