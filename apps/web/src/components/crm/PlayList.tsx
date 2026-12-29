"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BASIS_LABEL, CREATOR_OK, day, money, type Person, type PlayView } from "@/lib/crm-format";

const post = (body: unknown) => fetch("/api/crm/play", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, ...(await r.json().catch(() => ({}))) }) as { ok: boolean; error?: string }).catch(() => ({ ok: false, error: "Couldn't save. Try again." }));

/** Lines from the queue. Each says what to do and why; opening one shows the proof, what nobody has confirmed, and the buttons. */
export function PlayList({ plays, people, admin, owners = false, dates = null, empty, cap }: { plays: PlayView[]; /** how many to show before "more" */ cap?: number; people: Person[]; admin: boolean; owners?: boolean; /** the working days "Tomorrow" and "Next week" land on */ dates?: { tomorrow: string; week: string } | null; empty?: string }) {
  const [open, setOpen] = useState<string | null>(null); const [gone, setGone] = useState<Set<string>>(new Set());
  const [all, setAll] = useState(false); const left = plays.filter((p) => !gone.has(p.id)); const list = cap && !all && left.length > cap + 2 ? left.slice(0, cap) : left;
  if (!list.length) return empty ? <p className="empty">{empty}</p> : null;
  return (<>
    <div className="stack plays">
      {list.map((p) => <Play key={p.id} p={p} people={people} admin={admin} owners={owners} dates={dates} open={open === p.id} toggle={() => setOpen((o) => (o === p.id ? null : p.id))} drop={() => { setOpen(null); setGone((g) => new Set(g).add(p.id)); }} />)}
    </div>
    {(all || list.length < left.length) && <button type="button" className="more" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `${left.length - list.length} more`}</button>}
  </>);
}

function Play({ p, people, admin, owners, dates, open, toggle, drop }: { p: PlayView; people: Person[]; admin: boolean; owners: boolean; dates: { tomorrow: string; week: string } | null; open: boolean; toggle: () => void; drop: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [more, setMore] = useState(false); const [why, setWhy] = useState(""); const [ok, setOk] = useState(p.creatorOk); const [note, setNote] = useState(p.note || "");
  const closed = !["open", "waiting"].includes(p.status);
  async function act(body: Record<string, unknown>, leaves = true) {
    setBusy(true); setErr("");
    const r = p.nudgeId ? await fetch("/api/crm/nudge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: p.nudgeId, action: body.action === "snooze" ? "snooze" : "done" }) }).then((x) => ({ ok: x.ok, error: "" })).catch(() => ({ ok: false, error: "" })) : await post({ id: p.id, ...body });
    setBusy(false);
    if (!r.ok) { setErr(r.error || "Couldn't save. Try again."); return; }
    if (leaves) drop();
    router.refresh();
  }
  const tag = p.status === "won" ? "signed" : p.status === "lost" ? "lost" : p.status === "dropped" ? "not doing" : p.status === "waiting" ? (p.due ? `follow up ${day(p.due)}` : `since ${day(p.statusAt)}`) : p.snoozed ? `back ${day(p.snoozed)}` : p.dueText;
  const amount = p.won ? money(p.won.amount, p.won.currency) : money(p.amount, p.currency);
  return (
    <div className="play" data-open={open ? "" : undefined} data-closed={closed ? "" : undefined}>
      <button type="button" className="play-row" aria-expanded={open} onClick={toggle}>
        <span className="play-t"><b>{p.title}</b>{p.why && <span>{p.why}</span>}{p.closed && !closed && <span data-tone="late">{p.closed}</span>}</span>
        <span className="play-r">
          <span className="num">{amount}</span>
          <span className="play-s">{amount && !p.won && BASIS_LABEL[p.basis] ? `${BASIS_LABEL[p.basis]}, ` : ""}<em data-tone={p.dueTone && p.status === "open" && !p.snoozed ? p.dueTone : undefined}>{tag}</em>{owners && p.ownerFirst ? ` · ${p.ownerFirst}` : ""}</span>
        </span>
      </button>
      {open && (
        <div className="play-more">
          {p.facts.length > 0 && <ul className="proof">{p.facts.map((f, i) => <li key={i}>{f.url ? <a href={f.url} target="_blank" rel="noreferrer">{f.text}</a> : <span>{f.text}</span>}{f.date && <time>{day(f.date, true)}</time>}</li>)}</ul>}
          {p.gaps.length > 0 && <p className="play-gap"><b>Not confirmed:</b> {p.gaps.join(". ")}{/[.?!]$/.test(p.gaps[p.gaps.length - 1]) ? "" : "."}</p>}
          {(p.contact.name || p.contact.email) && <p className="play-gap"><b>Write to:</b> {[p.contact.name, p.contact.title].filter(Boolean).join(", ")}{p.contact.email ? `${p.contact.name ? ", " : ""}${p.contact.email}` : ""}{p.contact.note ? `. ${p.contact.note}` : ""}</p>}
          {p.creatorOkNote && <p className="play-gap"><b>{p.creatorFirst || "Creator"}:</b> {p.creatorOkNote}</p>}
          {p.note && closed && <p className="play-gap">{p.note}</p>}
          <div className="acts">
            {p.threadUrl && <a className="crm-btn" href={p.threadUrl} target="_blank" rel="noreferrer">Open the email</a>}
            {(p.dealId || p.won) && <Link className="crm-btn" href={`/crm?deal=${p.won?.dealId || p.dealId}`}>Open the deal</Link>}
            {!closed && p.status === "open" && !p.nudgeId && <button type="button" className="crm-btn crm-btn-main" disabled={busy} onClick={() => act({ action: "sent" })} title="Moves it to Waiting. It comes back if they answer or go quiet for a week.">Sent, waiting on them</button>}
            {p.status === "waiting" && <button type="button" className="crm-btn crm-btn-main" disabled={busy} onClick={() => act({ action: "reopen" })}>Back on my list</button>}
            {closed && p.status !== "won" && <button type="button" className="crm-btn" disabled={busy} onClick={() => act({ action: "reopen" })}>Put it back</button>}
            {!closed && <button type="button" className="crm-btn" disabled={busy} onClick={() => act({ action: "done" })}>Done</button>}
            {!closed && (p.nudgeId || !dates ? <button type="button" className="text-btn" disabled={busy} onClick={() => act({ action: "snooze" })}>Snooze</button> : <>
              <button type="button" className="text-btn" disabled={busy} onClick={() => act({ action: "snooze", until: dates.tomorrow })}>Tomorrow</button>
              <button type="button" className="text-btn" disabled={busy} onClick={() => act({ action: "snooze", until: dates.week })}>Next week</button>
            </>)}
            {!closed && !p.nudgeId && <button type="button" className="text-btn" aria-expanded={more} onClick={() => setMore((v) => !v)}>More</button>}
          </div>
          {more && !closed && !p.nudgeId && (
            <div className="play-edit fields">
              <label>{p.creatorFirst || "Creator"} is up for it<select value={ok} disabled={busy} onChange={(e) => { setOk(e.target.value); act({ action: "edit", creator_ok: e.target.value }, false); }}>{Object.entries(CREATOR_OK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label>Whose is it<select value={p.ownerId || ""} disabled={busy || !admin} onChange={(e) => act({ action: "edit", owner_id: e.target.value })}>{people.map((x) => <option key={x.id} value={x.id}>{x.first}</option>)}</select></label>
              <label>Do it by<input type="date" defaultValue={p.due || ""} disabled={busy} onChange={(e) => e.target.value && act({ action: "edit", due_on: e.target.value }, false)} /></label>
              <label>Note<input value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== (p.note || "") && act({ action: "edit", note }, false)} /></label>
              <div className="wide acts">
                <input className="crm-in" placeholder="Why not?" value={why} onChange={(e) => setWhy(e.target.value)} />
                <button type="button" className="crm-btn danger" disabled={busy} onClick={() => act({ action: "lost", note: why })}>They said no</button>
                <button type="button" className="crm-btn danger" disabled={busy} onClick={() => act({ action: "drop", note: why })}>Not doing it</button>
              </div>
            </div>
          )}
          {err && <p className="score-err" role="alert">{err}</p>}
        </div>
      )}
    </div>
  );
}
