import Link from "next/link";
import { redirect } from "next/navigation";
import { crmUser, loadCrm, sums } from "@/lib/crm";
import { monthName } from "@/lib/crm-format";
import { CrmTop, Face, Tag } from "@/components/crm/bits";

// The roster, a line each: whether the month is empty, who looks after them, what's open, what brands still owe.
export default async function CreatorsRoll() {
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me);
  const thisMonth = me.today.slice(0, 7); const nextMonth = new Date(Date.UTC(Number(thisMonth.slice(0, 4)), Number(thisMonth.slice(5, 7)), 1)).toISOString().slice(0, 7);
  const lateInMonth = Number(me.today.slice(8, 10)) >= 15;
  const person = new Map(data.people.map((p) => [p.id, p.first]));
  const rows = data.creators.filter((c) => me.admin || c.managerId === me.id).map((c) => {
    const mine = data.deals.filter((d) => d.creatorId === c.id && d.stage !== "lost");
    const has = (m: string) => mine.some((d) => d.stage !== "negotiating" && (d.project_month || d.due_at || "").slice(0, 7) === m);
    const out = mine.filter((d) => d.stage === "invoiced");
    return {
      c, open: mine.filter((d) => d.stage !== "paid_out").length, out, late: out.filter((d) => d.flag?.tone === "late").length,
      // a month with nothing in it: this one, or the next once this one is half gone
      gap: !c.active ? null : !has(thisMonth) ? thisMonth : lateInMonth && !has(nextMonth) ? nextMonth : null,
    };
  }).sort((a, b) => Number(b.c.active) - Number(a.c.active) || a.c.name.localeCompare(b.c.name));
  return (
    <>
      <CrmTop tab="creators" status={data.status} />
      <h1>Creators</h1>
      {rows.length ? (
        <div className="crows" role="table" aria-label="Creators">
          <div className="crow crow-head" role="row"><span role="columnheader">Creator</span><span role="columnheader"><span className="sr-only">Needs a deal</span></span><span role="columnheader" className="hide-s">Manager</span><span role="columnheader" className="r">Open</span><span role="columnheader" className="r">Out with brands</span></div>
          {rows.map(({ c, open, out, late, gap }) => (
            <Link key={c.id} href={`/crm/creators/${c.id}`} className="crow" role="row" data-left={c.active ? undefined : ""}>
              <span role="cell" className="who"><Face src={c.avatar} name={c.name} /><b>{c.name}</b></span>
              <span role="cell">{!c.active ? <Tag>Left the roster</Tag> : gap ? <Tag tone="soon">Nothing in {monthName(gap + "-01", true)}</Tag> : null}</span>
              <span role="cell" className="hide-s">{c.managerId ? person.get(c.managerId) || "" : ""}</span>
              <span role="cell" className="r num">{open || ""}</span>
              <span role="cell" className="r num">{late ? <Tag tone="late">{late} late</Tag> : null}{out.length ? sums(out.map((d) => ({ amount: d.rate, currency: d.currency }))) : ""}</span>
            </Link>
          ))}
        </div>
      ) : <p className="empty">No creators are assigned to you yet.</p>}
    </>
  );
}
