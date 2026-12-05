import Link from "next/link";
import { redirect } from "next/navigation";
import { weekStart, localDate } from "@creatorlens/engine";
import { crmUser, loadCrm, loadBooked, bookedMonthOf, awaitingContract, signedFrom, usdCad, inBoth, sums, type BookedLine } from "@/lib/crm";
import { money, monthName, day } from "@/lib/crm-format";
import { CrmTop } from "@/components/crm/bits";
import { GoalEdit } from "@/components/crm/GoalEdit";
import { Standings, Waiting, Months, type RankRow } from "@/components/crm/Standings";

// Who booked what this week, ranked. A deal counts the day its contract is signed, and it's credited to the deal's owner.
export default async function Leaderboard({ searchParams }: { searchParams: Promise<{ w?: string; by?: string }> }) {
  const me = await crmUser(); if (!me) redirect("/");
  const sp = await searchParams;
  const back = Math.max(0, Math.min(26, Math.floor(Number(sp.w) || 0))); const byDeals = sp.by === "deals";
  const data = await loadCrm(me);
  const booked = await loadBooked(me, data.creators);
  const fx = usdCad(me);
  const both = (l: BookedLine[]) => inBoth(l.map((b) => ({ amount: b.rate, currency: b.currency })), fx.rate);
  const keeps = (l: BookedLine[]) => inBoth(l.map((b) => ({ amount: b.commission, currency: b.currency })), fx.rate);
  const usdOf = (b: BookedLine) => (b.rate || 0) / (b.currency === "CAD" ? fx.rate : 1);
  const what = (b: BookedLine) => (b.mine ? `${b.brand} x ${b.creatorFirst}` : "A deal");
  const open = (b: BookedLine) => (b.mine ? `/crm?deal=${b.id}` : null);
  const href = (w: number, deals = byDeals) => { const q = [w ? `w=${w}` : "", deals ? "by=deals" : ""].filter(Boolean).join("&"); return `/crm/leaderboard${q ? `?${q}` : ""}`; };

  // the week: one row per person, best first
  const ws = weekStart(new Date(), me.tz, back), we = new Date(ws.getTime() + 7 * 864e5);
  const inWeek = booked.filter((b) => b.bookedAt && new Date(b.bookedAt) >= ws && new Date(b.bookedAt) < we);
  const onTeam = new Set(data.people.map((p) => p.id));
  const groups = [...data.people.map((p) => ({ id: p.id, name: p.first, avatar: p.avatar, lines: inWeek.filter((b) => b.ownerId === p.id) })), { id: "", name: "No owner", avatar: null as string | null, lines: inWeek.filter((b) => !b.ownerId || !onTeam.has(b.ownerId)) }]
    .filter((g) => g.id || g.lines.length).map((g) => ({ ...g, ...both(g.lines), n: g.lines.length }));
  type Group = (typeof groups)[number];
  const score = (g: Group) => (byDeals ? g.n : g.usd);
  groups.sort((a, b) => score(b) - score(a) || (byDeals ? b.usd - a.usd : b.n - a.n) || a.name.localeCompare(b.name));
  const best = Math.max(0, ...groups.map(score));
  const rows: RankRow[] = groups.map((g) => {
    const count = `${g.n} ${g.n === 1 ? "deal" : "deals"}`;
    return {
      id: g.id, name: g.name, avatar: g.avatar,
      rank: g.n ? 1 + groups.filter((o) => score(o) > score(g)).length : null, tied: g.n > 0 && groups.filter((o) => o.n && score(o) === score(g)).length > 1,
      reach: best ? score(g) / best : 0, main: byDeals ? count : money(g.usd), sub: g.n ? (byDeals ? [money(g.usd), money(g.cad, "CAD")] : [count, money(g.cad, "CAD")]) : [],
      lines: g.lines.slice().sort((a, b) => String(a.bookedAt).localeCompare(String(b.bookedAt))).map((l) => ({
        id: l.id, what: what(l), amount: money(l.rate, l.currency) || "amount to be set", href: open(l), weight: byDeals ? 1 : usdOf(l),
        when: l.bookedAt ? new Date(l.bookedAt).toLocaleDateString("en-US", { weekday: "short", timeZone: me.tz }) : "",
      })),
    };
  });
  const wk = both(inWeek); const wsDay = localDate(ws, me.tz), weDay = localDate(new Date(we.getTime() - 12 * 3600e3), me.tz);

  // the month, and the five before it
  const month = me.today.slice(0, 7); const goal = Number(me.settings.goals?.[month]) || null; const from = signedFrom(me);
  const inMonth = booked.filter((b) => bookedMonthOf(b, me) === month); const mo = both(inMonth);
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 - (5 - i), 1)).toISOString().slice(0, 7));
  const perMonth = months.map((m) => { const l = booked.filter((b) => bookedMonthOf(b, me) === m); return { m, n: l.length, ...both(l) }; });
  const top = Math.max(1, ...perMonth.map((x) => x.usd));
  const byCreator = data.creators.map((c) => ({ c, l: inMonth.filter((b) => b.creatorId === c.id && b.mine) })).filter((x) => x.l.length).sort((a, b) => both(b.l).usd - both(a.l).usd);
  const topC = Math.max(1, ...byCreator.map((x) => both(x.l).usd));
  const waiting = booked.filter((b) => awaitingContract(b, me)).sort((a, b) => String(b.bookedMonth || b.projectMonth || "").localeCompare(String(a.bookedMonth || a.projectMonth || "")) || (b.rate || 0) - (a.rate || 0));
  const tickets = Math.min(60, Math.max(goal || 0, inMonth.length));
  const rateNote = fx.day ? `CAD at the Bank of Canada rate for ${day(fx.day)}: US$1 is CA$${fx.rate.toFixed(4)}.` : `CAD at about ${fx.rate.toFixed(2)} to the US dollar until today's Bank of Canada rate loads.`;
  const title = back === 0 ? "Booked this week" : back === 1 ? "Booked last week" : `Booked the week of ${day(wsDay)}`;
  return (
    <>
      <CrmTop tab="leaderboard" status={data.status} />
      <div className="lb-head">
        <div>
          <h1>{title}</h1>
          <p>A deal counts the day its contract is signed. Credit goes to whoever owns the deal, which starts out as the creator&apos;s manager.{back > 0 ? " Weeks before this board kept signing dates only show the contracts it could find in the inbox, back to about four months." : ""}</p>
        </div>
        <div className="lb-tools">
          <div className="pick" role="group" aria-label="Rank by">
            <Link href={href(back, false)} aria-current={!byDeals ? "true" : undefined}>By value</Link>
            <Link href={href(back, true)} aria-current={byDeals ? "true" : undefined}>By deals</Link>
          </div>
          <Link className="crm-btn" href={href(back + 1)}>Earlier week</Link>
          {back > 0 && <Link className="crm-btn" href={href(back - 1)}>Later week</Link>}
        </div>
      </div>
      <Standings rows={rows} none={back === 0 ? "No contract signed yet this week" : "No contract signed that week"}
        lcd={[{ label: "WEEK", value: `${day(wsDay)} to ${day(weDay)}`.toUpperCase() }, { label: "BOOKED", value: String(inWeek.length) }, { label: "VALUE", value: money(wk.usd) }, { label: "IN CAD", value: money(wk.cad, "CAD") }, { label: "ROOTFOR KEEPS", value: money(keeps(inWeek).usd) }]} />
      <p className="lb-foot">{rateNote}</p>

      <section className="panel">
        <h2>{monthName(me.today, true)} so far: {inMonth.length} booked{goal ? ` of ${goal}` : ""}</h2>
        <p>{money(mo.usd)} in bookings ({money(mo.cad, "CAD")}), {money(keeps(inMonth).usd)} to Rootfor.{goal && inMonth.length >= goal ? " Goal met." : goal ? ` ${goal - inMonth.length} to go.` : ""}</p>
        {tickets > 0 && <div className="goal" aria-hidden>{Array.from({ length: tickets }, (_, i) => <i key={i} {...(i < inMonth.length ? (goal && i >= goal ? { "data-on": "", "data-over": "" } : { "data-on": "" }) : {})} />)}</div>}
        {me.admin && <div><GoalEdit month={month} goal={goal} label={monthName(me.today, true)} /></div>}
        <Waiting total={money(both(waiting).usd)} more={Math.max(0, waiting.length - 12)}
          lines={waiting.slice(0, 12).map((b) => ({ id: b.id, what: what(b), amount: money(b.rate, b.currency) || "amount to be set", href: open(b), why: b.bookedMonth ? `Brand Deal Tracker, ${monthName(b.bookedMonth, true)}` : b.source === "inbox" ? "From the inbox" : b.source === "manual" ? "Added by hand" : "Project tracker" }))} />
      </section>

      {byCreator.length > 0 && (
        <section className="panel">
          <h2>Who the {monthName(me.today, true)} bookings are for</h2>
          <div className="bars">{byCreator.map(({ c, l }) => <div className="bar" key={c.id}><Link href={`/crm/creators/${c.id}`}>{c.name}</Link><div><i style={{ width: `${Math.max(3, (both(l).usd / topC) * 100)}%` }} /></div><span className="num">{sums(l.map((b) => ({ amount: b.rate, currency: b.currency })))}</span></div>)}</div>
        </section>
      )}

      <section className="panel">
        <h2>Month by month</h2>
        <p>From {monthName(from + "-01", true)} {from.slice(0, 4)} a deal lands in the month its contract is signed. Earlier months are as filed in the Brand Deal Tracker, because signing dates weren&apos;t kept then. {rateNote}</p>
        <Months rows={perMonth.map((x) => ({ key: x.m, label: monthName(x.m + "-01", true), n: x.n, usd: money(x.usd), cad: money(x.cad, "CAD"), reach: x.usd / top, now: x.m === month }))} />
      </section>
    </>
  );
}
