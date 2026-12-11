import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { crmUser, loadCrm, loadCalls, loadThreads, sums } from "@/lib/crm";
import { STAGES, STAGE_LABEL, dealNote, money, monthName, day, dayTime, type DealView } from "@/lib/crm-format";
import { CrmTop, Face, Tag } from "@/components/crm/bits";
import { ManagerPick } from "@/components/crm/GoalEdit";
import { ReviewForm } from "@/components/crm/PlanEdit";
import { supabaseAdmin } from "@/lib/supabase";
import { planSettings, type Review } from "@/lib/crm-plan";
import { quarterMonths } from "@/lib/crm-plan-data";

const monthsAround = (today: string, back: number, ahead: number) => Array.from({ length: back + ahead + 1 }, (_, i) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - back + i, 1)).toISOString().slice(0, 7));
const monthOf = (d: DealView) => (d.project_month || d.due_at || d.go_live_at || "").slice(0, 7);

// One creator: their year as twelve bars, their open deals, and the money, calls and threads beside them.
export default async function CreatorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me);
  const c = data.creators.find((x) => x.id === id);
  if (!c || (!me.admin && c.managerId !== me.id)) notFound();
  const now = new Date();
  const [calls, threads, rev] = await Promise.all([
    loadCalls(me, new Date(now.getTime() - 45 * 864e5), new Date(now.getTime() + 30 * 864e5), { creatorId: c.id, creators: data.creators, people: data.people }),
    loadThreads(me, c.id, data.people),
    supabaseAdmin().from("roster_creators").select("crm_review").eq("id", c.id).maybeSingle(),
  ]);
  const review = (rev.data?.crm_review || {}) as Review;
  const deals = data.deals.filter((d) => d.creatorId === c.id && d.stage !== "lost");
  const real = deals.filter((d) => d.stage !== "negotiating");
  const months = monthsAround(me.today, 8, 3); const thisMonth = me.today.slice(0, 7); const nextMonth = months[months.indexOf(thisMonth) + 1]; const lateInMonth = Number(me.today.slice(8, 10)) >= 15;
  const perMonth = months.map((m) => { const l = real.filter((d) => monthOf(d) === m); return { m, n: l.length, sum: l.reduce((s, d) => s + (d.rate || 0), 0), text: sums(l.map((d) => ({ amount: d.rate, currency: d.currency }))) }; });
  const tallest = Math.max(1, ...perMonth.map((x) => x.sum));
  const open = deals.filter((d) => d.stage !== "paid_out").sort((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || String(a.due_at || a.project_month || "").localeCompare(String(b.due_at || b.project_month || "")));
  const done = deals.filter((d) => d.stage === "paid_out").sort((a, b) => String(b.paid_at || b.project_month || "").localeCompare(String(a.paid_at || a.project_month || "")));
  const year = me.today.slice(0, 4);
  const inYear = real.filter((d) => monthOf(d).startsWith(year));
  const out = deals.filter((d) => d.stage === "invoiced"); const owed = deals.filter((d) => d.stage === "paid"); const lateOut = out.filter((d) => d.flag?.tone === "late").length;
  const qm = quarterMonths(thisMonth); const inQuarter = real.filter((d) => qm.includes(monthOf(d)));
  const plan = planSettings(me.settings); const quietPick = plan.quiet.includes(c.id);
  const amt = (l: DealView[], k: "rate" | "fee") => sums(l.map((d) => ({ amount: d[k], currency: d.currency }))) || "$0";
  // the ones with a brand read first; a subject line with no brand in it is usually an invitation or a cold pitch
  const talks = [...threads.filter((t) => t.brand), ...threads.filter((t) => !t.brand)].slice(0, 6);
  const upcoming = calls.filter((k) => new Date(k.at) >= now).slice(0, 3); const past = calls.filter((k) => new Date(k.at) < now).reverse().slice(0, 3);
  const Row = ({ d }: { d: DealView }) => { const n = d.stage === "paid_out" ? null : dealNote(d); return (
    <Link className="deal four" href={`/crm?deal=${d.id}`}>
      <b>{d.brandShort}</b>
      <span className="who">{d.stage === "paid_out" ? monthName(d.project_month, true) : STAGE_LABEL[d.stage]}</span>
      <Tag tone={n?.tone}>{n?.text}</Tag>
      <span className="amt num">{d.rate != null ? money(d.rate, d.currency) : ""}</span>
    </Link>
  ); };
  return (
    <>
      <CrmTop tab="creators" status={data.status} />
      <div className="cp-top">
        <Face src={c.avatar} name={c.name} className="face" />
        <div>
          <h1>{c.name}</h1>
          {(c.handle || !c.active) && <p>{[c.handle ? `@${c.handle}` : "", c.active ? "" : "left the roster"].filter(Boolean).join(", ")}</p>}
        </div>
        <div className="tools">
          {me.admin && <ManagerPick creatorId={c.id} managerId={c.managerId} people={data.people.map((p) => ({ id: p.id, name: p.name }))} />}
          <Link className="crm-btn" href={`/creators/${c.id}`}>Pitch list</Link>
        </div>
      </div>

      <div className="cp">
        <div>
          <div className="year" role="list" aria-label="Booked by month">
            {perMonth.map((x) => { const gap = c.active && !x.n && (x.m === thisMonth || (x.m === nextMonth && lateInMonth)); return (
              <div key={x.m} role="listitem" title={`${monthName(x.m + "-01", true)}: ${x.n ? `${x.n} ${x.n === 1 ? "deal" : "deals"}, ${x.text}` : "nothing booked"}`} {...(x.m === thisMonth ? { "data-now": "" } : {})} {...(gap ? { "data-gap": "" } : {})}>
                <i style={{ height: x.n ? Math.round(6 + 40 * (x.sum / tallest)) : 2 }} />
                <span>{monthName(x.m + "-01")}</span>
              </div>
            ); })}
          </div>

          <section className="sec">
            <div className="sec-head"><h2>Open</h2><span className="count">{open.length || "Nothing open"}</span></div>
            {open.length > 0 && <div className="stack">{open.map((d) => <Row key={d.id} d={d} />)}</div>}
          </section>

          {done.length > 0 && (
            <details className="fold">
              <summary>Finished<span>{done.length}</span></summary>
              <div>{done.slice(0, 12).map((d) => <Row key={d.id} d={d} />)}{done.length > 12 && <p className="muted" style={{ marginTop: 10 }}>{done.length - 12} earlier ones are on the Deals page.</p>}</div>
            </details>
          )}
        </div>

        <aside className="side">
          <div>
            <h2>Money</h2>
            <div className="kv"><span>Booked in {year}</span><b>{amt(inYear, "rate")}</b></div>
            <div className="kv"><span>Out with brands</span><b data-tone={lateOut ? "late" : undefined}>{amt(out, "rate")}{lateOut ? `, ${lateOut} late` : ""}</b></div>
            <div className="kv"><span>Owed to {c.first}</span><b data-tone={owed.length ? "late" : undefined}>{amt(owed, "fee")}</b></div>
          </div>

          {c.active && <ReviewForm creatorId={c.id} first={c.first} review={review} quarter={amt(inQuarter, "rate")} objective={review.quarter_usd ? money(review.quarter_usd) : quietPick ? money(plan.quietDealUsd * 3) : ""} />}

          {(upcoming.length > 0 || past.length > 0) && (
            <div>
              <h2>Calls</h2>
              {upcoming.map((k) => <div className="call" key={k.id}><time>{dayTime(k.at, me.tz)}</time><b>{k.title}</b></div>)}
              {past.map((k) => (
                <div className="call" key={k.id}>
                  <time>{day(k.at, false, me.tz)}</time>
                  {k.notesUrl ? <a href={k.notesUrl} target="_blank" rel="noreferrer" title="Open the call notes">{k.title}</a> : <b>{k.title}</b>}
                  {k.notes && <details><summary>Notes</summary><p>{k.notes}</p></details>}
                </div>
              ))}
            </div>
          )}

          {threads.length > 0 && (
            <div>
              <h2>Conversations</h2>
              {talks.map((t) => { const last = [t.lastIn, t.lastOut].filter(Boolean).sort().pop(); const name = t.brand || t.subject || "Thread"; return (
                <div className="kv" key={t.id}>{t.url ? <a href={t.url} target="_blank" rel="noreferrer" title={t.subject}>{name}</a> : <span>{name}</span>}<time>{last ? day(last, false, me.tz) : ""}</time></div>
              ); })}
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
