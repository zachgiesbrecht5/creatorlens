"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { NudgeView } from "@/lib/crm-format";
import { Alerts } from "./Alerts";

// What needs someone, as tickets. Each one clears itself when the thing it's about is dealt with
// (the payment lands, the post goes live, a deal is booked); the buttons are for saying so sooner.
export function NeedsYou({ nudges, admin }: { nudges: NudgeView[]; admin: boolean }) {
  const [list, setList] = useState(nudges); useEffect(() => setList(nudges), [nudges]);
  const [everyone, setEveryone] = useState(false); const [all, setAll] = useState(false); const [alerts, setAlerts] = useState(false);
  const mine = list.filter((n) => n.mine); const others = list.length - mine.length;
  const shown = everyone ? list : mine;
  const visible = all ? shown : shown.slice(0, 6);
  async function act(id: string, action: "done" | "snooze" | "dismiss") {
    setList((l) => l.filter((n) => n.id !== id));
    await fetch("/api/crm/nudge", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, action }) }).catch(() => {});
  }
  const href = (n: NudgeView) => (n.kind === "approve" ? "/crm#from-inbox" : n.projectId ? `/crm?deal=${n.projectId}` : n.creatorId ? `/crm/creators/${n.creatorId}` : "/crm");
  return (
    <section className="need" aria-label="Needs you">
      <div className="need-head">
        <h2>{everyone ? "Needs the team" : "Needs you"}</h2>
        <span>{shown.length ? `${shown.length} open` : "all clear"}</span>
        <div className="need-tools">
          {admin && others > 0 && <button type="button" onClick={() => setEveryone((v) => !v)}>{everyone ? "Show mine only" : `Show the team's too (${others})`}</button>}
          <button type="button" aria-expanded={alerts} onClick={() => setAlerts((v) => !v)}>Phone alerts</button>
        </div>
      </div>
      {alerts && <Alerts />}
      {!shown.length ? (
        <div className="need-empty">Nothing needs you right now. Late payments, overdue content, a creator with an empty month and deals waiting for a yes show up here on their own.</div>
      ) : (
        <div className="need-row">
          {visible.map((n) => (
            <div key={n.id} className="ticket" data-sev={n.severity}>
              <div className="ticket-body">
                <div className="ticket-title"><Link href={href(n)}>{n.title}</Link></div>
                {n.detail && <div className="ticket-detail">{n.detail}</div>}
                {everyone && !n.mine && n.userName && <div className="ticket-who">for {n.userName}</div>}
              </div>
              {n.kind !== "approve" && (
                <div className="ticket-acts">
                  <button type="button" className="ok" onClick={() => act(n.id, "done")} title="Handled. It comes back in a week if it's still true.">Done</button>
                  <button type="button" onClick={() => act(n.id, "snooze")} title="Hide for three days">Snooze</button>
                  <button type="button" onClick={() => act(n.id, "dismiss")} title="Don't show this one again" aria-label="Don't show this one again">Never</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {shown.length > 6 && <button type="button" className="col-more" style={{ maxWidth: 260 }} onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${shown.length}`}</button>}
    </section>
  );
}
