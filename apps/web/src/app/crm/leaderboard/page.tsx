import Link from "next/link";
import { redirect } from "next/navigation";
import { weekStart, localDate } from "@creatorlens/engine";
import { crmUser, loadCrm, loadBooked, bookedMonthOf, bookedDay, awaitingContract, usdCad, inBoth, type BookedLine } from "@/lib/crm";
import { WHITE, money, monthName, day } from "@/lib/crm-format";
import { CrmTop } from "@/components/crm/bits";
import { GoalEdit } from "@/components/crm/GoalEdit";
import { Standings, Waiting, Booked, type RankRow } from "@/components/crm/Standings";
import { Key, Stacks } from "@/components/crm/Pearls";

// Who booked what this week, ranked by value. A deal counts the day its contract is signed (or the day it was filed in the Brand Deal Tracker), and it's credited
// to the deal's owner, which starts out as the creator's manager.
export default async function Leaderboard({ searchParams }: { searchParams: Promise<{ w?: string }> }) {
  const me = await crmUser(); if (!me) redirect("/");
  const back = Math.max(0, Math.min(26, Math.floor(Number((await searchParams).w) || 0)));
  const data = await loadCrm(me);
  const booked = await loadBooked(me, data.creators);
  const fx = usdCad(me);
  const both = (l: BookedLine[]) => inBoth(l.map((b) => ({ amount: b.rate, currency: b.currency })), fx.rate);
  const what = (b: BookedLine) => `${b.brand} x ${b.creatorFirst}`;
  const open = (b: BookedLine) => (b.mine ? `/crm?deal=${b.id}` : null);
  const week = (w: number) => `/crm/leaderboard${w ? `?w=${w}` : ""}`;

  // the week: one row per person, best first
  const ws = weekStart(new Date(), me.tz, back), we = new Date(ws.getTime() + 7 * 864e5);
  const inWeek = booked.filter((b) => { const at = bookedDay(b, me); return !!at && new Date(at) >= ws && new Date(at) < we; });
  const onTeam = new Set(data.people.map((p) => p.id));
  const groups = [...data.people.map((p) => ({ id: p.id, name: p.first, avatar: p.avatar, c: p.c, lines: inWeek.filter((b) => b.ownerId === p.id) })), { id: "", name: "No owner", avatar: null as string | null, c: WHITE, lines: inWeek.filter((b) => !b.ownerId || !onTeam.has(b.ownerId)) }]
    .filter((g) => g.id || g.lines.length).map((g) => ({ ...g, usd: both(g.lines).usd, n: g.lines.length }))
    .sort((a, b) => b.usd - a.usd || b.n - a.n || a.name.localeCompare(b.name));
  const best = Math.max(0, ...groups.map((g) => g.usd));
  const rows: RankRow[] = groups.map((g) => ({
    id: g.id, name: g.name, avatar: g.avatar, c: g.c, rank: g.n ? 1 + groups.filter((o) => o.usd > g.usd).length : null, reach: best ? g.usd / best : 0, total: g.n ? money(g.usd) : "",
    lines: g.lines.slice().sort((a, b) => String(bookedDay(a, me)).localeCompare(String(bookedDay(b, me)))).map((l) => ({ id: l.id, what: what(l), amount: money(l.rate, l.currency), usd: both([l]).usd, href: open(l) })),
  }));
  const wk = both(inWeek); const wsDay = localDate(ws, me.tz), weDay = localDate(new Date(we.getTime() - 12 * 3600e3), me.tz);

  // the month, and the five before it
  const month = me.today.slice(0, 7); const goal = Number(me.settings.goals?.[month]) || null;
  const inMonth = booked.filter((b) => bookedMonthOf(b, me) === month); const mo = both(inMonth);
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 - (5 - i), 1)).toISOString().slice(0, 7));
  // each month's deals grouped by who booked them, so a colour reads as one block
  const order = (id: string | null) => { const i = data.people.findIndex((p) => p.id === id); return i < 0 ? 99 : i; };
  const perMonth = months.map((m) => { const l = booked.filter((b) => bookedMonthOf(b, me) === m).sort((a, b) => order(a.ownerId) - order(b.ownerId)); return { m, n: l.length, ...both(l), deals: l.map((b) => data.people[order(b.ownerId)]?.c ?? WHITE) }; });
  const waiting = booked.filter((b) => awaitingContract(b, me)).sort((a, b) => String(b.bookedMonth || b.projectMonth || "").localeCompare(String(a.bookedMonth || a.projectMonth || "")) || (b.rate || 0) - (a.rate || 0));
  const title = back === 0 ? <>This <em>week</em></> : back === 1 ? <>Last <em>week</em></> : <>Week of <em>{day(wsDay)}</em></>;
  return (
    <>
      <CrmTop tab="leaderboard" status={data.status} title={title} sub={inWeek.length ? `${inWeek.length} booked, ${money(wk.usd)}` : back === 0 ? "Nothing booked yet" : "Nothing booked"}>
        <div className="lb-nav">
          {back < 26 && <Link className="icon-btn" href={week(back + 1)} aria-label="Earlier week">‹</Link>}
          <span>{day(wsDay)} to {day(weDay)}</span>
          {back > 0 ? <Link className="icon-btn" href={week(back - 1)} aria-label="Later week">›</Link> : null}
        </div>
      </CrmTop>
      <Standings rows={rows} />

      <section className="sec">
        <div className="sec-head">
          <h2>{monthName(me.today, true)}</h2>
          <span className="count">{inMonth.length}{goal ? ` of ${goal}` : ""} booked{mo.usd ? `, ${money(mo.usd)}` : ""}</span>
          {me.admin && <div className="tools"><GoalEdit month={month} goal={goal} label={monthName(me.today, true)} /></div>}
        </div>
        {goal ? <div className="progress" role="img" aria-label={`${inMonth.length} of ${goal} deals`}><i style={{ width: `${Math.min(100, (inMonth.length / goal) * 100)}%` }} /></div> : null}
        <Booked title={`All ${inMonth.length} booked in ${monthName(me.today, true)}`} lines={inMonth.slice().sort((a, b) => (b.rate || 0) - (a.rate || 0)).map((b) => ({ id: b.id, what: what(b), amount: money(b.rate, b.currency), href: open(b) }))} />
        <Waiting total={money(both(waiting).usd)} more={Math.max(0, waiting.length - 12)} lines={waiting.slice(0, 12).map((b) => ({ id: b.id, what: what(b), amount: money(b.rate, b.currency), href: open(b) }))} />
      </section>

      <section className="sec">
        <div className="sec-head"><h2>Month by month</h2><div className="tools"><Key people={data.people.map((p) => ({ name: p.first, c: p.c }))} /></div></div>
        <Stacks label="Booked each month" months={perMonth.map((x) => ({ key: x.m, label: monthName(x.m + "-01", true), n: x.n, top: money(x.usd), under: x.n ? money(x.cad, "CAD") : "", now: x.m === month, deals: x.deals }))} />
        <p className="foot">Deals count in the month they&apos;re filed under in the Brand Deal Tracker, or the day the contract is signed. CAD at {fx.day ? `the Bank of Canada rate for ${day(fx.day)}` : `about ${fx.rate.toFixed(2)}`}.</p>
      </section>
    </>
  );
}
