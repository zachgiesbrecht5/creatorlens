import Link from "next/link";
import { redirect } from "next/navigation";
import { weekStart, localDate } from "@creatorlens/engine";
import { crmUser, loadCrm, loadBooked, bookedMonthOf, sums, type BookedLine } from "@/lib/crm";
import { money, monthName, day } from "@/lib/crm-format";
import { CrmTop, Face } from "@/components/crm/bits";
import { GoalEdit } from "@/components/crm/GoalEdit";

// The week's bookings as tapes: one per person, a line per deal, longest tape wins.
export default async function Leaderboard({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const me = await crmUser(); if (!me) redirect("/");
  const back = Math.max(0, Math.min(26, Math.floor(Number((await searchParams).w) || 0)));
  const data = await loadCrm(me);
  const booked = await loadBooked(me, data.creators);
  const ws = weekStart(new Date(), me.tz, back), we = new Date(ws.getTime() + 7 * 864e5);
  const inWeek = booked.filter((b) => b.bookedAt && new Date(b.bookedAt) >= ws && new Date(b.bookedAt) < we);
  const total = (l: BookedLine[]) => l.reduce((s, b) => s + (b.rate || 0), 0);
  const tapes = [...data.people.map((p) => ({ id: p.id, name: p.first, avatar: p.avatar, lines: inWeek.filter((b) => b.ownerId === p.id) })), { id: "", name: "Unassigned", avatar: null, lines: inWeek.filter((b) => !b.ownerId || !data.people.some((p) => p.id === b.ownerId)) }]
    .filter((t) => t.id || t.lines.length).sort((a, b) => total(b.lines) - total(a.lines) || b.lines.length - a.lines.length || a.name.localeCompare(b.name));
  const month = me.today.slice(0, 7); const goal = Number(me.settings.goals?.[month]) || null;
  const inMonth = booked.filter((b) => bookedMonthOf(b, me.tz) === month);
  const months = Array.from({ length: 6 }, (_, i) => { const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 - (5 - i), 1)); return d.toISOString().slice(0, 7); });
  const perMonth = months.map((m) => { const l = booked.filter((b) => bookedMonthOf(b, me.tz) === m); return { m, n: l.length, sum: total(l) }; });
  const top = Math.max(1, ...perMonth.map((x) => x.sum));
  const byCreator = data.creators.map((c) => ({ c, l: inMonth.filter((b) => b.creatorId === c.id && b.mine) })).filter((x) => x.l.length).sort((a, b) => total(b.l) - total(a.l));
  const topC = Math.max(1, ...byCreator.map((x) => total(x.l)));
  const wsDay = localDate(ws, me.tz), weDay = localDate(new Date(we.getTime() - 12 * 3600e3), me.tz);
  const wkLabel = `${day(wsDay)} to ${day(weDay)}`;
  const tickets = Math.min(60, Math.max(goal || 0, inMonth.length));
  return (
    <>
      <CrmTop tab="leaderboard" status={data.status} />
      <div className="lb-head">
        <div><h1>{back === 0 ? "Booked this week" : back === 1 ? "Booked last week" : `Booked the week of ${day(wsDay)}`}</h1><p>A deal counts the day the creator says yes or it's filed in the Brand Deal Tracker. Credit goes to whoever owns the deal.{back > 0 && !inWeek.length ? " The trackers don't record the day a deal was booked, so weeks from before this board was switched on only show deals with a yes in email. The month totals below count everything." : ""}</p></div>
        <div style={{ display: "flex", gap: 8 }}>
          <Link className="crm-btn" href={`/crm/leaderboard?w=${back + 1}`}>Earlier week</Link>
          {back > 0 && <Link className="crm-btn" href={back === 1 ? "/crm/leaderboard" : `/crm/leaderboard?w=${back - 1}`}>Later week</Link>}
        </div>
      </div>
      <div className="desk"><div className="desk-in lb" style={{ ["--cols" as string]: tapes.length }}>
        <div className="machine">
          <div className="machine-face">
            <span className="machine-brand">Sponsorprint</span>
            <div className="lcd" role="status"><div><span>WEEK</span><b>{wkLabel.toUpperCase()}</b></div><div><span>BOOKED</span><b>{inWeek.length}</b></div><div><span>VALUE</span><b>{sums(inWeek.map((b) => ({ amount: b.rate, currency: b.currency })))}</b></div><div><span>ROOTFOR KEEPS</span><b>{sums(inWeek.map((b) => ({ amount: b.commission, currency: b.currency })))}</b></div></div>
          </div>
          <div className="slots" style={{ gap: "0 14px", padding: "0 14px" }}>
            {tapes.map((t, i) => <div className="slot" key={t.id || "none"}><div className="slot-top"><i className="led" data-tone={t.lines.length ? (i === 0 ? "ok" : "soon") : undefined} /><span className="slot-name">{t.name}</span>{i === 0 && t.lines.length > 0 && <span className="slot-n">in front</span>}</div><div className="slot-mouth" /></div>)}
          </div>
        </div>
        <div className="tapes">
          {tapes.map((t, i) => (
            <div className="tape" key={t.id || "none"} style={{ ["--c" as string]: i }}>
              <div className="tape-who"><Face src={t.avatar} name={t.name} /><b>{t.name}</b><span>{t.lines.length} {t.lines.length === 1 ? "deal" : "deals"}</span></div>
              {t.lines.sort((a, b) => String(a.bookedAt).localeCompare(String(b.bookedAt))).map((l) => (
                <div className="tape-line" key={l.id}>
                  <b>{l.mine ? l.brand : "A deal"}</b><span className="amt">{money(l.rate, l.currency, true) || "to be set"}</span>
                  <i>{l.mine ? `for ${l.creatorFirst}` : "theirs"}</i><i className="amt">{l.bookedAt ? new Date(l.bookedAt).toLocaleDateString("en-US", { weekday: "short", timeZone: me.tz }) : ""}</i>
                </div>
              ))}
              {!t.lines.length && <div className="tape-none">{back === 0 ? "Nothing booked yet this week" : "Nothing booked that week"}</div>}
              <div className="tape-sum"><span>TOTAL</span><b>{sums(t.lines.map((b) => ({ amount: b.rate, currency: b.currency })))}</b></div>
              <div className="tape-sub"><span>Rootfor keeps</span><span>{sums(t.lines.map((b) => ({ amount: b.commission, currency: b.currency })))}</span></div>
            </div>
          ))}
        </div>
      </div></div>

      <section className="panel">
        <h2>{monthName(me.today, true)} so far: {inMonth.length} booked{goal ? ` of ${goal}` : ""}</h2>
        <p>{sums(inMonth.map((b) => ({ amount: b.rate, currency: b.currency })))} in bookings, {sums(inMonth.map((b) => ({ amount: b.commission, currency: b.currency })))} to Rootfor.{goal && inMonth.length >= goal ? " Goal met." : goal ? ` ${goal - inMonth.length} to go.` : ""}</p>
        {tickets > 0 && <div className="goal" aria-hidden>{Array.from({ length: tickets }, (_, i) => <i key={i} {...(i < inMonth.length ? (goal && i >= goal ? { "data-on": "", "data-over": "" } : { "data-on": "" }) : {})} />)}</div>}
        {me.admin && <div><GoalEdit month={month} goal={goal} label={monthName(me.today, true)} /></div>}
      </section>

      {byCreator.length > 0 && (
        <section className="panel">
          <h2>Who the {monthName(me.today, true)} bookings are for</h2>
          <div className="bars">{byCreator.map(({ c, l }) => <div className="bar" key={c.id}><Link href={`/crm/creators/${c.id}`}>{c.name}</Link><div><i style={{ width: `${Math.max(3, (total(l) / topC) * 100)}%` }} /></div><span className="num">{sums(l.map((b) => ({ amount: b.rate, currency: b.currency })))}</span></div>)}</div>
        </section>
      )}

      <section className="panel">
        <h2>Month by month</h2>
        <p>Bookings by the month they were booked in.</p>
        <div className="bars">{perMonth.map((x) => <div className="bar" key={x.m}><span>{monthName(x.m + "-01", true)}</span><div><i style={{ width: `${x.sum ? Math.max(3, (x.sum / top) * 100) : 0}%` }} /></div><span className="num">{x.n ? `${x.n} for ${money(x.sum)}` : "none"}</span></div>)}</div>
      </section>
    </>
  );
}
