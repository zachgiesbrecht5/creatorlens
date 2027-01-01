import { Suspense } from "react";
import { redirect } from "next/navigation";
import { crmUser, loadCrm, loadBooked, bookedMonthOf, bookedDay, usdCad, inBoth } from "@/lib/crm";
import { WHITE, money, moneyShort, monthName } from "@/lib/crm-format";
import { clock } from "@/lib/crm-plan-data";
import { Board } from "@/components/crm/Board";
import { NeedsYou } from "@/components/crm/NeedsYou";
import { Unmatched } from "@/components/crm/Unmatched";
import { CrmTop } from "@/components/crm/bits";
import { Key, Ring } from "@/components/crm/Pearls";

/** One figure on a small card of its own. */
function Figure({ label, value, note, late }: { label: string; value: string; note: string; late?: string }) {
  return <div className="figure"><span>{label}</span><b className="num">{value}</b><small>{note}{late && <em>{late}</em>}</small></div>;
}

// The deals page: the month so far and what needs someone, what the inbox couldn't place, then every deal under the stage it's in.
export default async function DealsPage() {
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me); const booked = await loadBooked(me, data.creators); const fx = usdCad(me).rate;
  const { min } = clock(me); const hello = min < 12 * 60 ? "Good morning" : min < 17 * 60 ? "Good afternoon" : "Good evening";

  // the month, a pearl a deal in the order they were signed
  const month = me.today.slice(0, 7), goal = Number(me.settings.goals?.[month]) || 0; const pearl = new Map(data.people.map((p) => [p.id, p.c]));
  const inMonth = booked.filter((b) => bookedMonthOf(b, me) === month).sort((a, b) => String(bookedDay(a, me) || a.createdAt).localeCompare(String(bookedDay(b, me) || b.createdAt)));
  const usd = (l: { rate: number | null; currency: string }[]) => inBoth(l.map((d) => ({ amount: d.rate, currency: d.currency })), fx).usd;
  const by = data.people.map((p) => ({ name: p.first, c: p.c, n: inMonth.filter((b) => b.ownerId === p.id).length })).filter((p) => p.n);

  const out = data.deals.filter((d) => d.stage === "invoiced"), talks = data.deals.filter((d) => d.stage === "negotiating"), owed = data.deals.filter((d) => d.stage === "paid");
  const late = out.filter((d) => d.flag?.tone === "late").length; const many = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return (
    <>
      <CrmTop tab="deals" status={data.status} title={<>{hello}, <em>{me.name.split(/\s+/)[0]}</em></>} />
      {me.admin && data.status.mailNote && <div className="crm-note">{data.status.mailNote}</div>}
      {me.admin && data.status.sheetsNote && <div className="crm-note">{data.status.sheetsNote}</div>}
      {me.admin && <Unmatched names={data.status.unmatched} creators={data.creators} />}
      <div className="desk">
        <section className="sec month" aria-label={`${monthName(me.today, true)} so far`}>
          <div className="sec-head"><h2>{monthName(me.today, true)}</h2><span className="count">{goal ? `${inMonth.length} of ${goal} deals` : many(inMonth.length, "deal")}</span></div>
          <Ring of={goal} label={`${inMonth.length}${goal ? ` of ${goal}` : ""} booked, ${money(usd(inMonth))}`} lit={inMonth.map((b) => ({ c: pearl.get(b.ownerId || "") ?? WHITE, title: `${b.brand} x ${b.creatorFirst}${b.rate ? `, ${money(b.rate, b.currency)}` : ""}` }))}>
            <b className="num">{moneyShort(usd(inMonth))}</b><span>booked</span>
          </Ring>
          <Key people={by} />
        </section>
        <NeedsYou nudges={data.nudges} admin={me.admin} />
        <div className="figures">
          <Figure label="Out with brands" value={money(usd(out))} note={many(out.length, "invoice")} late={late ? `${late} late` : undefined} />
          <Figure label="In talks" value={money(usd(talks))} note={many(talks.length, "deal")} />
          {owed.length > 0 && <Figure label="Owed to creators" value={money(inBoth(owed.map((d) => ({ amount: d.fee, currency: d.currency })), fx).usd)} note={many(owed.length, "payout")} />}
        </div>
      </div>
      <Suspense><Board deals={data.deals} pending={data.pending} people={data.people} creators={data.creators} me={{ id: me.id, admin: me.admin }} fx={fx} /></Suspense>
    </>
  );
}
