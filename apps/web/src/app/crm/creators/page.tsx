import Link from "next/link";
import { redirect } from "next/navigation";
import { crmUser, loadCrm, inBoth, sums, usdCad } from "@/lib/crm";
import { WHITE, monthName } from "@/lib/crm-format";
import { CrmTop, Face, Tag } from "@/components/crm/bits";
import { Bead, Key } from "@/components/crm/Pearls";

const BACK = 6, AHEAD = 2;

// The roster as a calendar: a line each, a pearl for every month with work in it, and a ring where this month is still
// empty. Colour is who looks after them. Then what's open and what brands still owe.
export default async function CreatorsRoll() {
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me); const fx = usdCad(me).rate;
  const thisMonth = me.today.slice(0, 7); const months = Array.from({ length: BACK + AHEAD + 1 }, (_, i) => new Date(Date.UTC(Number(thisMonth.slice(0, 4)), Number(thisMonth.slice(5, 7)) - 1 - BACK + i, 1)).toISOString().slice(0, 7));
  const nextMonth = months[BACK + 1]; const lateInMonth = Number(me.today.slice(8, 10)) >= 15;
  const person = new Map(data.people.map((p) => [p.id, p]));
  const rows = data.creators.filter((c) => me.admin || c.managerId === me.id).map((c) => {
    const mine = data.deals.filter((d) => d.creatorId === c.id && d.stage !== "lost"), real = mine.filter((d) => d.stage !== "negotiating");
    const per = months.map((m) => { const l = real.filter((d) => (d.project_month || d.due_at || "").slice(0, 7) === m); return { m, n: l.length, usd: inBoth(l.map((d) => ({ amount: d.rate, currency: d.currency })), fx).usd, text: l.length ? sums(l.map((d) => ({ amount: d.rate, currency: d.currency }))) : "" }; });
    const out = mine.filter((d) => d.stage === "invoiced"); const has = (m: string) => per.some((x) => x.m === m && x.n);
    return {
      c, per, open: mine.filter((d) => d.stage !== "paid_out").length, out, late: out.filter((d) => d.flag?.tone === "late").length,
      // a month with nothing in it: this one, or the next once this one is half gone
      gap: !c.active ? null : !has(thisMonth) ? thisMonth : lateInMonth && !has(nextMonth) ? nextMonth : null,
    };
  }).sort((a, b) => Number(b.c.active) - Number(a.c.active) || a.c.name.localeCompare(b.c.name));
  const big = Math.max(1, ...rows.flatMap((r) => r.per.map((x) => x.usd)));
  const empty = (m: string) => rows.filter((r) => r.gap === m).length; const nobody = empty(thisMonth), soon = empty(nextMonth);
  const say = (n: number, m: string) => `${n} ${n === 1 ? "creator has" : "creators have"} nothing in ${monthName(m + "-01", true)}`;
  const managers = data.people.filter((p) => rows.some((r) => r.c.active && r.c.managerId === p.id));
  return (
    <>
      <CrmTop tab="creators" status={data.status} title={<>Every <em>creator</em></>} sub={[nobody ? say(nobody, thisMonth) : "", soon ? say(soon, nextMonth) : ""].filter(Boolean).join(", ") || (rows.length ? "Everyone has work this month" : undefined)} />
      {rows.length ? (
        <section className="sec">
          {managers.length > 1 && <Key people={managers.map((p) => ({ name: p.first, c: p.c }))} />}
          <div className="roll" role="table" aria-label="Creators">
            <div className="roll-row roll-head" role="row">
              <span role="columnheader">Creator</span>
              {months.map((m) => <span key={m} role="columnheader" className="mo" data-now={m === thisMonth ? "" : undefined}>{monthName(m + "-01")}</span>)}
              <span role="columnheader" className="r">Open</span><span role="columnheader" className="r">Out with brands</span>
            </div>
            {rows.map(({ c, per, open, out, late, gap }) => { const pearl = person.get(c.managerId || "")?.c ?? WHITE; return (
              <Link key={c.id} href={`/crm/creators/${c.id}`} className="roll-row" role="row" data-left={c.active ? undefined : ""}>
                <span role="cell" className="who"><Face src={c.avatar} name={c.name} /><b>{c.name}</b>{!c.active && <Tag>left</Tag>}</span>
                {per.map((x) => <span key={x.m} role="cell" className="mo" data-now={x.m === thisMonth ? "" : undefined} data-gap={x.m === gap ? "" : undefined} title={`${monthName(x.m + "-01", true)}: ${x.n ? `${x.n} ${x.n === 1 ? "deal" : "deals"}, ${x.text}` : "nothing"}`}>
                  {x.n ? <Bead c={pearl} size={11 + 13 * Math.sqrt(x.usd / big)} /> : <i className="none" aria-hidden />}<span className="sr-only">{x.n ? `${x.n}, ${x.text}` : "nothing"}</span>
                </span>)}
                <span role="cell" className="r num">{open || ""}</span>
                <span role="cell" className="r num">{late ? <Tag tone="late">{late} late</Tag> : null}{out.length ? sums(out.map((d) => ({ amount: d.rate, currency: d.currency }))) : ""}</span>
              </Link>
            ); })}
          </div>
        </section>
      ) : <p className="empty">No creators are assigned to you yet.</p>}
    </>
  );
}
