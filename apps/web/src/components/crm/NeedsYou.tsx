"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { NudgeView } from "@/lib/crm-format";

const CAP = 5;
const Check = () => <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3.5 8.5l3 3 6-7" /></svg>;
const Dots = () => <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden><circle cx="3.5" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="12.5" cy="8" r="1.25" /></svg>;

// Reminders that come off the deals themselves, a line each. A line clears itself when the thing it's about is dealt
// with (the payment lands, the post goes live, the contract is signed); the tick says so sooner, and the dots hold the rest.
export function NeedsYou({ nudges, title, detail = false }: { nudges: NudgeView[]; /** a section heading; without one it's just the lines */ title?: string; /** say what to do about it under each line */ detail?: boolean }) {
  const [list, setList] = useState(nudges); useEffect(() => setList(nudges), [nudges]);
  const [all, setAll] = useState(false); const [menu, setMenu] = useState<string | null>(null);
  const visible = all ? list : list.slice(0, CAP);
  async function act(id: string, action: "done" | "snooze" | "dismiss") {
    setMenu(null); setList((l) => l.filter((n) => n.id !== id));
    await fetch("/api/crm/nudge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, action }) }).catch(() => {});
  }
  const href = (n: NudgeView) => (n.projectId ? `/crm?deal=${n.projectId}` : n.creatorId ? `/crm/creators/${n.creatorId}` : "/crm");
  const body = <>
    {visible.length > 0 && (
      <ul className="list">
        {visible.map((n) => (
          <li key={n.id}>
            <i className="dot" data-sev={n.severity} aria-hidden />
            {detail && n.detail ? <span className="n-two"><Link href={href(n)}>{n.title}</Link><span>{n.detail}</span></span> : <Link className="n-title" href={href(n)} title={n.detail || undefined}>{n.title}</Link>}
            <span className="n-acts">
              {menu === n.id && <>
                <button type="button" className="text-btn" onClick={() => act(n.id, "snooze")} title="Hide for three days">Snooze</button>
                <button type="button" className="text-btn" onClick={() => act(n.id, "dismiss")} title="Don't show this one again">Never</button>
              </>}
              <button type="button" className="icon-btn" aria-label="Snooze or hide" aria-expanded={menu === n.id} onClick={() => setMenu((m) => (m === n.id ? null : n.id))}><Dots /></button>
              <button type="button" className="icon-btn" aria-label="Done" title="Done. It comes back in a week if it's still true." onClick={() => act(n.id, "done")}><Check /></button>
            </span>
          </li>
        ))}
      </ul>
    )}
    {list.length > CAP && <button type="button" className="more" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `${list.length - CAP} more`}</button>}
  </>;
  return title ? <section className="sec"><div className="sec-head"><h2>{title}</h2><span className="count">{list.length || "All clear"}</span></div>{body}</section> : body;
}
