import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { crmUser, loadCrm, loadCalls, loadThreads, sums } from "@/lib/crm";
import { STAGES, STAGE_LABEL, money, moneyShort, monthName, day, dayTime, type DealView } from "@/lib/crm-format";
import { CrmTop, Face, Mark } from "@/components/crm/bits";
import { ManagerPick } from "@/components/crm/GoalEdit";

const monthsAround = (today: string, back: number, ahead: number) => Array.from({ length: back + ahead + 1 }, (_, i) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - back + i, 1)).toISOString().slice(0, 7));
const monthOf = (d: DealView) => (d.project_month || d.due_at || d.go_live_at || "").slice(0, 7);

// One creator: their year, their deals, their money, their calls, the conversations about them.
export default async function CreatorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me);
  const c = data.creators.find((x) => x.id === id);
  if (!c || (!me.admin && c.managerId !== me.id)) notFound();
  const now = new Date();
  const [calls, threads] = await Promise.all([
    loadCalls(me, new Date(now.getTime() - 45 * 864e5), new Date(now.getTime() + 30 * 864e5), { creatorId: c.id, creators: data.creators, people: data.people }),
    loadThreads(me, c.id, data.people),
  ]);
  const deals = data.deals.filter((d) => d.creatorId === c.id && d.stage !== "lost");
  const real = deals.filter((d) => d.stage !== "negotiating");
  const months = monthsAround(me.today, 8, 3); const thisMonth = me.today.slice(0, 7); const nextMonth = months[months.indexOf(thisMonth) + 1]; const lateInMonth = Number(me.today.slice(8, 10)) >= 15;
  const open = deals.filter((d) => d.stage !== "paid_out").sort((a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || String(a.due_at || a.project_month || "").localeCompare(String(b.due_at || b.project_month || "")));
  const done = deals.filter((d) => d.stage === "paid_out").sort((a, b) => String(b.paid_at || b.project_month || "").localeCompare(String(a.paid_at || a.project_month || "")));
  const year = me.today.slice(0, 4);
  const inYear = real.filter((d) => monthOf(d).startsWith(year));
  const out = deals.filter((d) => d.stage === "invoiced"); const owed = deals.filter((d) => d.stage === "paid");
  const paidYear = done.filter((d) => (d.paid_at || "").startsWith(year));
  const amt = (l: DealView[], k: "rate" | "fee" | "commission") => sums(l.map((d) => ({ amount: d[k], currency: d.currency })));
  const upcoming = calls.filter((k) => new Date(k.at) >= now).slice(0, 4); const past = calls.filter((k) => new Date(k.at) < now).reverse().slice(0, 5);
  const manager = data.people.find((p) => p.id === c.managerId);
  const Row = ({ d }: { d: DealView }) => (
    <Link className="rowd" href={`/crm?deal=${d.id}`}>
      <Mark domain={d.domain} name={d.brandShort} />
      <span style={{ minWidth: 0 }}><b>{d.brandShort}</b><small>{d.title || monthName(d.project_month, true)}</small></span>
      <span style={{ minWidth: 0 }}><small style={{ fontFamily: "var(--sans)", fontSize: 12.5, color: "#aeb5c0" }}>{d.deliverables || ""}</small></span>
      <span className="st">{STAGE_LABEL[d.stage]}{d.flag && <em data-tone={d.flag.tone}>{d.flag.text}</em>}</span>
      <span className="num">{d.rate != null ? money(d.rate, d.currency) : ""}</span>
    </Link>
  );
  return (
    <>
      <CrmTop tab="creators" status={data.status} />
      <div className="cp-top">
        <Face src={c.avatar} name={c.name} className="face" />
        <div>
          <h1>{c.name}</h1>
          <p>{c.handle ? `@${c.handle}` : ""}{c.active ? "" : " (no longer on the roster)"}{manager ? `${c.handle ? ", " : ""}managed by ${manager.first}` : ""}</p>
        </div>
        <div className="acts">
          {me.admin && <ManagerPick creatorId={c.id} managerId={c.managerId} people={data.people.map((p) => ({ id: p.id, name: p.name }))} />}
          <Link className="crm-btn" href={`/creators/${c.id}`}>Lane and pitch list</Link>
        </div>
      </div>

      <div className="cp">
        <div>
          <div className="year" role="list" aria-label="Deals by month">
            {months.map((m) => { const l = real.filter((d) => monthOf(d) === m); const gap = c.active && !l.length && (m === thisMonth || (m === nextMonth && lateInMonth)); return (
              <div key={m} role="listitem" {...(l.length ? { "data-on": "" } : {})} {...(m === thisMonth ? { "data-now": "" } : {})} {...(gap ? { "data-gap": "" } : {})}>
                <span>{monthName(m + "-01")}{m.endsWith("-01") ? ` ${m.slice(2, 4)}` : ""}</span>
                {l.length ? <><b>{moneyShort(l.reduce((s, d) => s + (d.rate || 0), 0))}</b><small>{l.length} {l.length === 1 ? "deal" : "deals"}</small></> : <small style={{ marginTop: "auto" }}>{gap ? "nothing booked" : m > thisMonth ? "open" : ""}</small>}
              </div>
            ); })}
          </div>

          <div className="sec-h"><h2>In motion</h2><span>{open.length} {open.length === 1 ? "deal" : "deals"}</span></div>
          {open.length ? <div className="rows">{open.map((d) => <Row key={d.id} d={d} />)}</div> : <p className="muted" style={{ marginTop: 10 }}>Nothing in motion. An offer you send {c.first} lands here on its own.</p>}

          {done.length > 0 && <><div className="sec-h"><h2>Finished</h2><span>{done.length} paid out</span></div><div className="rows">{done.slice(0, 8).map((d) => <Row key={d.id} d={d} />)}</div>{done.length > 8 && <p className="muted" style={{ marginTop: 8 }}>{done.length - 8} earlier ones are on the board under Paid out.</p>}</>}
        </div>

        <aside className="side">
          <div className="card-ink">
            <h3>Money</h3>
            <div className="kv"><span>Booked for {year}</span><b>{amt(inYear, "rate") || "$0"}</b></div>
            <div className="kv"><span>Rootfor's share of that</span><b>{amt(inYear, "commission") || "$0"}</b></div>
            <div className="kv"><span>Out with brands</span><b data-tone={out.some((d) => d.flag?.tone === "late") ? "late" : undefined}>{out.length ? amt(out, "rate") : "$0"}{out.some((d) => d.flag?.tone === "late") ? `, ${out.filter((d) => d.flag?.tone === "late").length} late` : ""}</b></div>
            <div className="kv"><span>Owed to {c.first} now</span><b data-tone={owed.length ? "late" : undefined}>{owed.length ? amt(owed, "fee") : "$0"}</b></div>
            <div className="kv"><span>Paid to {c.first} in {year}</span><b>{amt(paidYear, "fee") || "$0"}</b></div>
          </div>

          <div className="card-ink">
            <h3>Calls</h3>
            {!upcoming.length && !past.length && <p className="muted">No calls in the last six weeks or the next four. Calendar invitations that name {c.first} show up here.</p>}
            {upcoming.map((k) => <div className="call" key={k.id}><time>{dayTime(k.at, me.tz)}{k.repeating ? ", repeats" : ""}</time><b>{k.title}</b></div>)}
            {past.map((k) => (
              <div className="call" key={k.id}>
                <time>{dayTime(k.at, me.tz)}</time><b>{k.title}</b>
                {k.notes && <details><summary>Notes from the call</summary><p>{k.notes}</p>{k.notesUrl && <a href={k.notesUrl} target="_blank" rel="noreferrer">Open the full notes</a>}</details>}
              </div>
            ))}
          </div>

          <div className="card-ink">
            <h3>Conversations</h3>
            {!threads.length && <p className="muted">No brand threads about {c.first} read yet.</p>}
            {threads.map((t) => (
              <div className="call" key={t.id}>
                <time>{t.lastIn ? `they wrote ${day(t.lastIn, false, me.tz)}` : ""}{t.lastIn && t.lastOut ? ", " : ""}{t.lastOut ? `we wrote ${day(t.lastOut, false, me.tz)}` : ""}{t.ownerName ? ` (${t.ownerName})` : ""}</time>
                {t.url ? <a href={t.url} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: "#fff" }}>{t.brand || t.subject || "Thread"}</a> : <b>{t.brand || t.subject}</b>}
                {t.brand && t.subject && <div className="muted" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.subject}</div>}
              </div>
            ))}
          </div>
        </aside>
      </div>
    </>
  );
}
