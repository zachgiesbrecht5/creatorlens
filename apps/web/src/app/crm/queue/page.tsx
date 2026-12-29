import Link from "next/link";
import { redirect } from "next/navigation";
import { addWorkdays } from "@creatorlens/engine";
import { crmUser, loadCrm, usdCad } from "@/lib/crm";
import { KIND_HINT, KIND_LABEL, PLAY_KINDS, money } from "@/lib/crm-format";
import { CrmTop } from "@/components/crm/bits";
import { PlayList } from "@/components/crm/PlayList";
import { AddPlay } from "@/components/crm/AddPlay";
import { inOrder, inWriting, loadPlays } from "@/lib/crm-today";

export const metadata = { title: "Queue | Sponsorprint" };

// Every open move, by what kind of money it is. Today shows one person's next five; this is the whole list.
export default async function QueuePage({ searchParams }: { searchParams: Promise<{ who?: string; creator?: string }> }) {
  const me = await crmUser(); if (!me) redirect("/");
  const data = await loadCrm(me); const fx = usdCad(me).rate; const sp = await searchParams; const all = await loadPlays(me, data);
  const who = data.people.find((p) => p.id === sp.who), creator = data.creators.find((c) => c.id === sp.creator);
  const plays = all.filter((p) => (!who || p.ownerId === who.id) && (!creator || p.creatorId === creator.id)); const live = plays.filter((p) => p.status === "open" || p.status === "waiting"), shut = plays.filter((p) => ["won", "lost", "dropped"].includes(p.status)).sort((a, b) => b.statusAt.localeCompare(a.statusAt));
  const w = inWriting(live, fx); const creators = data.creators.filter((c) => c.active && (me.admin || c.managerId === me.id)); const link = (q: Record<string, string | undefined>) => { const u = new URLSearchParams(Object.entries({ who: who?.id, creator: creator?.id, ...q }).filter(([, v]) => v) as [string, string][]); return `/crm/queue${u.size ? `?${u}` : ""}`; };
  const list = { people: data.people, admin: me.admin, dates: { tomorrow: addWorkdays(me.today, 1), week: addWorkdays(me.today, 5) } }; const owners = data.people.filter((p) => all.some((x) => x.ownerId === p.id));
  return (
    <>
      <CrmTop tab="queue" status={data.status} />
      <div className="lb-head">
        <div><h1>Queue</h1><p className="lb-sub">{live.length} open{w.n ? `. ${w.text} of it is in writing, across ${w.n}` : ""}. Amounts are only ones somebody wrote down.</p></div>
        <AddPlay creators={creators.map((c) => ({ id: c.id, name: c.name }))} people={me.admin ? data.people : data.people.filter((p) => p.id === me.id)} me={me.id} today={me.today} />
      </div>
      <div className="q-filter">
        {me.admin && owners.length > 1 && <nav className="who" aria-label="Whose">{[<Link key="all" href={link({ who: undefined })} aria-current={!who ? "page" : undefined}>Everyone</Link>, ...owners.map((p) => <Link key={p.id} href={link({ who: p.id })} aria-current={who?.id === p.id ? "page" : undefined}>{p.first}</Link>)]}</nav>}
        <nav className="who" aria-label="Which creator">{[<Link key="all" href={link({ creator: undefined })} aria-current={!creator ? "page" : undefined}>All creators</Link>, ...creators.map((c) => <Link key={c.id} href={link({ creator: c.id })} aria-current={creator?.id === c.id ? "page" : undefined}>{creators.filter((x) => x.first === c.first).length > 1 ? c.name : c.first}</Link>)]}</nav>
      </div>
      {PLAY_KINDS.map((k) => { const l = inOrder(live.filter((p) => p.kind === k), me.today, fx); if (!l.length) return null; return (
        <section className="sec" key={k}><div className="sec-head"><h2>{KIND_LABEL[k]}</h2><span className="count">{l.length}. {KIND_HINT[k]}</span></div><PlayList plays={l} {...list} owners={me.admin && !who} cap={10} /></section>
      ); })}
      {!live.length && <p className="empty">Nothing open{who ? ` for ${who.first}` : ""}{creator ? ` about ${creator.first}` : ""}.</p>}
      {shut.length > 0 && <details className="fold sec-fold"><summary>Closed<span>{shut.length}{shut.some((p) => p.status === "won") ? `, ${shut.filter((p) => p.status === "won").length} signed` : ""}</span></summary><div><PlayList plays={shut} {...list} owners={me.admin && !who} /></div></details>}
    </>
  );
}
