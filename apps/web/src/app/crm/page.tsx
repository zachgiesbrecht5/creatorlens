import { Suspense } from "react";
import { redirect } from "next/navigation";
import { crmUser, loadCrm, periods, bookedMonthOf, sums } from "@/lib/crm";
import { monthName } from "@/lib/crm-format";
import { Board, type Lcd } from "@/components/crm/Board";
import { NeedsYou } from "@/components/crm/NeedsYou";
import { Unmatched } from "@/components/crm/Unmatched";
import { CrmTop } from "@/components/crm/bits";

// The deal board: every deal as a slip under the stage it's in, what needs someone on top.
export default async function DealsPage() {
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me);
  const per = periods(me);
  const live = data.deals.filter((d) => d.stage !== "lost");
  const week = live.filter((d) => d.stage !== "negotiating" && d.booked_at && new Date(d.booked_at) >= per.weekStart && new Date(d.booked_at) < per.weekEnd);
  const out = live.filter((d) => d.stage === "invoiced"); const owed = live.filter((d) => d.stage === "paid");
  const month = me.today.slice(0, 7);
  const lcd: Lcd = {
    week: { n: week.length, sum: sums(week.map((d) => ({ amount: d.rate, currency: d.currency }))) },
    out: { sum: sums(out.map((d) => ({ amount: d.rate, currency: d.currency }))), late: out.filter((d) => d.flag?.tone === "late").length },
    owed: { n: owed.length, sum: sums(owed.map((d) => ({ amount: d.fee, currency: d.currency }))) },
    month: { label: monthName(me.today, true), n: live.filter((d) => d.stage !== "negotiating" && bookedMonthOf(d, me.tz) === month).length, goal: Number(me.settings.goals?.[month]) || null },
  };
  return (
    <>
      <CrmTop tab="deals" status={data.status} />
      {me.admin && data.status.mailNote && <div className="crm-note">{data.status.mailNote}</div>}
      {me.admin && data.status.sheetsNote && <div className="crm-note">{data.status.sheetsNote}</div>}
      {me.admin && <Unmatched names={data.status.unmatched} creators={data.creators} />}
      <NeedsYou nudges={data.nudges} admin={me.admin} />
      <Suspense><Board deals={data.deals} pending={data.pending} people={data.people} creators={data.creators} me={{ id: me.id, admin: me.admin }} lcd={lcd} /></Suspense>
    </>
  );
}
