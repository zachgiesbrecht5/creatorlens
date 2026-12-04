import Link from "next/link";
import { redirect } from "next/navigation";
import { crmUser, loadCrm, loadCalls, sums } from "@/lib/crm";
import { monthName, dayTime } from "@/lib/crm-format";
import { CrmTop, Face } from "@/components/crm/bits";

const monthsAround = (today: string, back: number, ahead: number) => Array.from({ length: back + ahead + 1 }, (_, i) => new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - back + i, 1)).toISOString().slice(0, 7));

// The roster as a roll: who's booked, who has an empty month coming, who's owed money.
export default async function CreatorsRoll() {
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me);
  const now = new Date();
  const calls = await loadCalls(me, now, new Date(now.getTime() + 21 * 864e5), { creators: data.creators, people: data.people });
  const months = monthsAround(me.today, 7, 3); const thisMonth = me.today.slice(0, 7); const nextMonth = months[months.indexOf(thisMonth) + 1];
  const lateInMonth = Number(me.today.slice(8, 10)) >= 15;
  const person = new Map(data.people.map((p) => [p.id, p.first]));
  const rows = data.creators.filter((c) => me.admin || c.managerId === me.id).map((c) => {
    const mine = data.deals.filter((d) => d.creatorId === c.id && d.stage !== "lost");
    const real = mine.filter((d) => d.stage !== "negotiating");
    const perMonth = months.map((m) => real.filter((d) => (d.project_month || d.due_at || "").slice(0, 7) === m).length);
    const out = mine.filter((d) => d.stage === "invoiced"); const owed = mine.filter((d) => d.stage === "paid");
    return { c, perMonth, open: mine.filter((d) => ["negotiating", "booked", "production", "live"].includes(d.stage)).length, out, late: out.filter((d) => d.flag?.tone === "late").length, owed, call: calls.find((k) => k.creatorId === c.id) || null };
  }).sort((a, b) => Number(b.c.active) - Number(a.c.active) || a.c.name.localeCompare(b.c.name));
  return (
    <>
      <CrmTop tab="creators" status={data.status} />
      <div className="lb-head"><div><h1>Creators</h1><p>Twelve months at a glance: a filled block is a month with work in it. A red outline is a month that's coming up empty.</p></div></div>
      <div style={{ overflowX: "auto" }}>
        <table className="roll">
          <thead><tr><th>Creator</th><th>Managed by</th><th>{monthName(months[0] + "-01")} to {monthName(months[months.length - 1] + "-01")}</th><th className="r">In motion</th><th className="r">Out with brands</th><th className="r">Owed to them</th><th>Next call</th></tr></thead>
          <tbody>
            {rows.map(({ c, perMonth, open, out, late, owed, call }) => (
              <tr key={c.id} className={c.active ? undefined : "left"}>
                <td><Link href={`/crm/creators/${c.id}`} className="who"><Face src={c.avatar} name={c.name} /><span>{c.name}<small>{c.active ? (c.handle ? `@${c.handle}` : "") : "no longer on the roster"}</small></span></Link></td>
                <td>{c.managerId ? person.get(c.managerId) || "" : ""}</td>
                <td><span className="months" aria-label={`Deals per month: ${perMonth.join(", ")}`}>{months.map((m, i) => <i key={m} title={`${monthName(m + "-01", true)}: ${perMonth[i]} ${perMonth[i] === 1 ? "deal" : "deals"}`} {...(perMonth[i] ? { "data-n": Math.min(3, perMonth[i]) } : {})} {...(m === thisMonth ? { "data-now": "" } : {})} {...(c.active && !perMonth[i] && (m === thisMonth || (m === nextMonth && lateInMonth)) ? { "data-gap": "" } : {})} />)}</span></td>
                <td className="r num">{open || ""}</td>
                <td className="r num">{out.length ? sums(out.map((d) => ({ amount: d.rate, currency: d.currency }))) : ""}{late ? <span style={{ color: "var(--red-lit)" }}> {late} late</span> : null}</td>
                <td className="r num">{owed.length ? sums(owed.map((d) => ({ amount: d.fee, currency: d.currency }))) : ""}</td>
                <td className="num" style={{ fontSize: 12 }}>{call ? dayTime(call.at, me.tz) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="muted" style={{ marginTop: 16 }}>No creators are assigned to you yet. An owner can assign them from a creator's page.</p>}
    </>
  );
}
