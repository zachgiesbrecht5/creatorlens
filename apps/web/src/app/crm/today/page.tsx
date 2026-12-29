import Link from "next/link";
import { redirect } from "next/navigation";
import { crmUser, loadCrm, usdCad } from "@/lib/crm";
import { money, moneyShort, day } from "@/lib/crm-format";
import { CrmTop } from "@/components/crm/bits";
import { PlayList } from "@/components/crm/PlayList";
import { DraftList } from "@/components/crm/DraftList";
import { CheckFirst } from "@/components/crm/CheckFirst";
import { NeedsYou } from "@/components/crm/NeedsYou";
import { AlertsButton } from "@/components/crm/Alerts";
import { deskFor, deskNumbers, loadDrafts, loadPlays, nextWorkday } from "@/lib/crm-today";

export const metadata = { title: "Today | Sponsorprint" };

/** One number and the one line that makes sense of it. */
function Stat({ label, value, of, share }: { label: string; value: string; of?: string; share?: number }) {
  return (
    <div className="goal"><span className="goal-l">{label}</span><b className="num">{value}</b><span className="goal-of">{of}</span>
      {share != null && <div className="progress" role="img" aria-label={`${Math.round(share * 100)}%`}><i style={{ width: `${Math.min(100, share * 100)}%` }} /></div>}</div>
  );
}

// What one person should work on today and why: five moves first, then the rest in the order they're worth doing,
// then the paperwork, what's with the other side, and the emails that need a look before they go anywhere.
export default async function TodayPage({ searchParams }: { searchParams: Promise<{ who?: string }> }) {
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me); const fx = usdCad(me).rate; const plays = await loadPlays(me, data);
  const asked = (await searchParams).who; const everyone = me.admin && asked === "team";
  const who = me.admin && asked && data.people.some((p) => p.id === asked) ? asked : me.id; const person = data.people.find((p) => p.id === who);
  const desk = deskFor(who, me, data, plays, fx); const [n, drafts] = await Promise.all([deskNumbers(me, data, plays, fx, everyone ? null : who), loadDrafts(me, who)]);
  // the people with something on their list, the viewer first
  const team = data.people.filter((p) => p.id === me.id || plays.some((x) => x.ownerId === p.id) || data.nudges.some((x) => x.userId === p.id)).sort((a, b) => Number(b.id === me.id) - Number(a.id === me.id) || a.first.localeCompare(b.first));
  const creators = data.creators.filter((c) => c.active).map((c) => ({ id: c.id, name: c.name })); const list = { people: data.people, admin: me.admin, dates: { tomorrow: nextWorkday(me.today, 1), week: nextWorkday(me.today, 5) } };
  const left = n.goal - n.booked; const weeks = n.started ? Math.max(1, Math.ceil((Date.UTC(n.year + 1, 0, 1) - Date.parse(me.today + "T00:00:00Z")) / (7 * 864e5))) : 52;
  const title = new Date(me.today + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  return (
    <>
      <CrmTop tab="today" status={data.status} />
      {me.admin && data.status.mailNote && <div className="crm-note">{data.status.mailNote}</div>}
      <div className="lb-head">
        <h1>{title}</h1>
        <div className="today-tools">
          {me.admin && team.length > 1 && (
            <nav className="who" aria-label="Whose list">
              {team.map((p) => <Link key={p.id} href={p.id === me.id ? "/crm/today" : `/crm/today?who=${p.id}`} aria-current={!everyone && p.id === who ? "page" : undefined}>{p.first}</Link>)}
              <Link href="/crm/today?who=team" aria-current={everyone ? "page" : undefined}>Everyone</Link>
            </nav>
          )}
          <AlertsButton />
        </div>
      </div>
      <div className="goals">
        <Stat label={`Booked in ${n.year}`} value={money(n.booked)} of={`of ${moneyShort(n.goal)}. ${money(Math.round(left / weeks / 100) * 100)} a week gets there`} share={n.booked / n.goal} />
        <Stat label="Agreed, not signed" value={money(n.unsigned.usd)} of={n.unsigned.n ? `${n.unsigned.n} ${n.unsigned.n === 1 ? "deal" : "deals"}` : "nothing waiting"} />
        <Stat label="Average deal, last 3 months" value={money(n.average.now)} of={n.average.was ? `${money(n.average.was)} the 3 before` : ""} />
        <Stat label="Signed from the queue" value={money(n.won.usd)} of={n.won.n ? `${n.won.n} ${n.won.n === 1 ? "deal" : "deals"}` : n.since ? `counting since ${day(n.since)}` : ""} />
      </div>

      {everyone ? team.map((p) => { const d = deskFor(p.id, me, data, plays, fx); return (
        <section className="sec" key={p.id}>
          <div className="sec-head"><h2>{p.first}</h2><span className="count">{d.first.length ? `${d.first.length + d.next.length} to do, ${d.waiting.length} waiting on brands` : "Nothing on the list"}</span><div className="tools"><Link className="text-btn" href={`/crm/today?who=${p.id}`}>Open</Link></div></div>
          <PlayList plays={d.first} {...list} />
        </section>
      ); }) : (
        <>
          <section className="sec">
            <div className="sec-head"><h2>{who === me.id ? "Do first" : `${person?.first} does first`}</h2><span className="count">{desk.first.length ? "Due first, then money already in writing, then size" : ""}</span></div>
            <PlayList plays={desk.first} {...list} empty="Nothing due. The queue has what comes next." />
            {desk.next.length > 0 && <details className="fold"><summary>Then<span>{desk.next.length}</span></summary><div><PlayList plays={desk.next} {...list} /></div></details>}
            {desk.waiting.length > 0 && <details className="fold"><summary>Waiting on brands<span>{desk.waiting.length}</span></summary><div><PlayList plays={desk.waiting} {...list} /></div></details>}
          </section>
          {desk.paperwork.length > 0 && <NeedsYou title="Money and paperwork" nudges={desk.paperwork} />}
          {desk.gaps.length > 0 && (
            <section className="sec">
              <div className="sec-head"><h2>Empty months</h2><span className="count">Open a creator for their Q1 plan</span></div>
              <ul className="list">{desk.gaps.map((g) => <li key={g.creatorId}><i className="dot" data-sev={2} aria-hidden /><Link className="n-title" href={`/crm/creators/${g.creatorId}`}>{g.what}</Link></li>)}</ul>
            </section>
          )}
          {desk.records.length > 0 && <details className="fold sec-fold"><summary>Records to fix<span>{desk.records.length}</span></summary><div><NeedsYou nudges={desk.records} /></div></details>}
          {desk.quiet.length > 0 && <details className="fold sec-fold"><summary>Gone quiet<span>{desk.quiet.length}</span></summary><div><NeedsYou nudges={desk.quiet} /></div></details>}
        </>
      )}

      <section className="sec">
        <div className="sec-head"><h2>Before you write</h2><span className="count">Checks the inbox, the outreach log, agreements and drafts</span></div>
        <CheckFirst creators={creators} />
      </section>
      {!everyone && (
        <section className="sec">
          <div className="sec-head"><h2>Drafts to look at</h2><span className="count">{drafts.hidden ? `${drafts.hidden} in ${person?.first}'s mailbox. Only ${person?.first} sees which` : drafts.fix.length ? `${drafts.fix.length} of ${drafts.read} saved drafts` : ""}</span></div>
          {who === me.id && <DraftList planned={drafts.planned} fix={drafts.fix} read={drafts.read} tz={me.tz} />}
        </section>
      )}
    </>
  );
}
