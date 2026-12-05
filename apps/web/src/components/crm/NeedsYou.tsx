"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { NudgeView } from "@/lib/crm-format";
import { Alerts } from "./Alerts";

const CAP = 5;
const Check = () => <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3.5 8.5l3 3 6-7" /></svg>;
const Dots = () => <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden><circle cx="3.5" cy="8" r="1.25" /><circle cx="8" cy="8" r="1.25" /><circle cx="12.5" cy="8" r="1.25" /></svg>;
const Bell = () => <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 11V7.2a4 4 0 018 0V11l1.2 1.6H2.8L4 11z" /><path d="M6.6 14.2a1.5 1.5 0 002.8 0" /></svg>;

// What needs someone, a line each. A line clears itself when the thing it's about is dealt with (the payment
// lands, the post goes live, the contract is signed); the tick says so sooner, and the dots hold the rest.
export function NeedsYou({ nudges, admin }: { nudges: NudgeView[]; admin: boolean }) {
  const [list, setList] = useState(nudges); useEffect(() => setList(nudges), [nudges]);
  const [team, setTeam] = useState(false); const [all, setAll] = useState(false); const [alerts, setAlerts] = useState(false); const [menu, setMenu] = useState<string | null>(null);
  // inbox items have their own list right below, so the line that only points at it would say it twice
  const real = list.filter((n) => n.kind !== "approve");
  const mine = real.filter((n) => n.mine); const others = real.length - mine.length;
  const shown = team ? real : mine;
  const visible = all ? shown : shown.slice(0, CAP);
  async function act(id: string, action: "done" | "snooze" | "dismiss") {
    setMenu(null); setList((l) => l.filter((n) => n.id !== id));
    await fetch("/api/crm/nudge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, action }) }).catch(() => {});
  }
  const href = (n: NudgeView) => (n.projectId ? `/crm?deal=${n.projectId}` : n.creatorId ? `/crm/creators/${n.creatorId}` : "/crm");
  return (
    <section className="sec" aria-label="Needs you">
      <div className="sec-head">
        <h2>{team ? "Needs the team" : "Needs you"}</h2>
        <span className="count">{shown.length || "All clear"}</span>
        <div className="tools">
          {admin && others > 0 && <button type="button" className="text-btn" aria-pressed={team} onClick={() => { setTeam((v) => !v); setAll(false); }}>Team ({others})</button>}
          <button type="button" className="icon-btn" aria-expanded={alerts} aria-label="Phone alerts" title="Phone alerts" onClick={() => setAlerts((v) => !v)}><Bell /></button>
        </div>
      </div>
      {alerts && <Alerts />}
      {visible.length > 0 && (
        <ul className="list">
          {visible.map((n) => (
            <li key={n.id}>
              <i className="dot" data-sev={n.severity} aria-hidden />
              <Link className="n-title" href={href(n)} title={n.detail || undefined}>{n.title}</Link>
              {team && !n.mine && n.userName && <span className="n-who">{n.userName}</span>}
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
      {shown.length > CAP && <button type="button" className="more" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `${shown.length - CAP} more`}</button>}
    </section>
  );
}
