import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { addWorkdays, addDays, type Term } from "@creatorlens/engine";
import { crmUser, loadCrm, loadCalls, loadThreads, sums, usdCad } from "@/lib/crm";
import { STAGES, STAGE_LABEL, dealNote, money, monthName, day, dayTime, type DealView, type PlanLine, type Strategy } from "@/lib/crm-format";
import { CrmTop, Face, Tag } from "@/components/crm/bits";
import { ManagerPick } from "@/components/crm/GoalEdit";
import { ReviewForm } from "@/components/crm/PlanEdit";
import { PlayList } from "@/components/crm/PlayList";
import { inOrder, loadPlays, loadTerms } from "@/lib/crm-today";
import { supabaseAdmin } from "@/lib/supabase";
import { planSettings, type Review } from "@/lib/crm-plan";
import { quarterMonths } from "@/lib/crm-plan-data";

const monthsAround = (today: string, back: number, ahead: number) => Array.from({ length: back + ahead + 1 }, (_, i) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - back + i, 1)).toISOString().slice(0, 7));
const monthOf = (d: DealView) => (d.project_month || d.due_at || d.go_live_at || "").slice(0, 7);

/** The quarter's plan: a sentence, then what it rests on. Dates and closed categories come from the agreements on file, so they stay current. */
function Q1({ plan, terms, today, first }: { plan: Strategy; terms: (Term & { ends_note?: string | null })[]; today: string; first: string }) {
  const until = (t: Term & { ends_note?: string | null }) => (t.ends_on ? `until ${day(t.ends_on, t.ends_on.slice(0, 4) !== today.slice(0, 4))}` : t.ends_note || "no end date found");
  const src = (t: Term) => (t.basis === "signed" ? "" : t.basis === "draft" ? ", draft agreement" : ", from emails");
  const closed: PlanLine[] = terms.filter((t) => t.kind === "exclusivity" && (!t.ends_on || t.ends_on >= today)).sort((a, b) => String(a.ends_on || "9").localeCompare(String(b.ends_on || "9"))).map((t) => ({ text: `${t.what}, ${until(t)} (${t.brand}${src(t)})`, url: t.source_url }));
  const rights: PlanLine[] = terms.filter((t) => t.kind === "usage" && (!t.ends_on || (t.ends_on >= addDays(today, -30) && t.ends_on <= addDays(today, 120)))).sort((a, b) => String(a.ends_on || "9").localeCompare(String(b.ends_on || "9"))).map((t) => ({ text: `${t.brand}: ${t.what.replace(/^./, (c) => c.toLowerCase())}, ${t.ends_on && t.ends_on < today ? `ended ${day(t.ends_on)}` : until(t)}`, url: t.source_url }));
  const rows: [string, PlanLine[] | undefined][] = [["Wants", plan.goals], ["Dates", plan.dates], ["Audience", plan.audience], ["What works", plan.works], ["Sell", plan.sell], ["Closed to", closed], ["Ads running", rights], ["Stay away", plan.avoid], [`Ask ${first}`, plan.ask?.map((text) => ({ text }))]];
  const shown = rows.filter(([, l]) => l?.length) as [string, PlanLine[]][];
  if (!plan.line && !shown.length) return null;
  return (
    <section className="sec q1">
      <div className="sec-head"><h2>{plan.quarter || "This quarter"}</h2>{plan.updated_at && <span className="count">Written {day(plan.updated_at)}</span>}</div>
      {plan.line && <p className="q1-line">{plan.line}</p>}
      <dl>{shown.map(([k, l]) => [<dt key={k}>{k}</dt>, <dd key={k + "d"}>{l.map((x, i) => <p key={i}>{x.url ? <a href={x.url} target="_blank" rel="noreferrer">{x.text}</a> : x.text}{x.date ? <time> {day(x.date)}</time> : null}</p>)}</dd>])}</dl>
    </section>
  );
}

// One creator: their year as twelve bars, the quarter's plan and its moves, their open deals, and the money, calls and threads beside them.
export default async function CreatorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me);
  const c = data.creators.find((x) => x.id === id);
  if (!c || (!me.admin && c.managerId !== me.id)) notFound();
  const now = new Date();
  const [calls, threads, rev, plays, terms] = await Promise.all([
    loadCalls(me, new Date(now.getTime() - 45 * 864e5), new Date(now.getTime() + 30 * 864e5), { creatorId: c.id, creators: data.creators, people: data.people }),
    loadThreads(me, c.id, data.people),
    supabaseAdmin().from("roster_creators").select("crm_review,crm_strategy").eq("id", c.id).maybeSingle(),
    loadPlays(me, data, { creatorId: c.id }), loadTerms(me.orgId, c.id),
  ]);
  const plan1 = (rev.data?.crm_strategy || {}) as Strategy; const moves = inOrder(plays.filter((p) => p.status === "open" || p.status === "waiting"), me.today, usdCad(me).rate);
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

          {c.active && <Q1 plan={plan1} terms={terms} today={me.today} first={c.first} />}
          {moves.length > 0 && (
            <section className="sec">
              <div className="sec-head"><h2>Next moves</h2><span className="count">{moves.length}</span>{moves.length > 6 && <div className="tools"><Link className="text-btn" href={`/crm/queue?creator=${c.id}`}>All of them</Link></div>}</div>
              <PlayList plays={moves.slice(0, 6)} people={data.people} admin={me.admin} owners={me.admin} dates={{ tomorrow: addWorkdays(me.today, 1), week: addWorkdays(me.today, 5) }} />
            </section>
          )}
          <section className="sec">
            <div className="sec-head"><h2>Open deals</h2><span className="count">{open.length || "None"}</span></div>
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
