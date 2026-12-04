"use client";
import { useEffect, useState } from "react";

type State = { on: boolean; topic: string | null; team: boolean; admin: boolean };
const post = (body: unknown) => fetch("/api/crm/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, ...(await r.json().catch(() => ({}))) }));

// The same list, pushed to a phone through the free ntfy app. Weekdays in working hours, never more than
// one every three hours, and a push carries names only, never an amount.
export function Alerts() {
  const [st, setSt] = useState<State | null>(null); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(""); const [copied, setCopied] = useState(false);
  const load = () => fetch("/api/crm/settings").then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) setSt(j); else setMsg("Couldn't load your alert settings. Reload the page."); }).catch(() => setMsg("Couldn't load your alert settings. Reload the page."));
  useEffect(() => { load(); }, []);
  async function send(body: unknown) {
    setBusy(true); setMsg("");
    const r = await post(body);
    setBusy(false);
    if (!r.ok) { setMsg(r.error || "That didn't save. Try again."); return; }
    await load();
  }
  async function copy(topic: string) {
    try { await navigator.clipboard.writeText(topic); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { setMsg("Couldn't copy. Select the topic and copy it by hand."); }
  }
  if (!st) return <div className="alerts" role="status">{msg || "Loading your alert settings…"}</div>;
  return (
    <div className="alerts">
      {!st.team && (
        <p className="alerts-team">
          {st.admin ? "Phone alerts are switched off for the whole team, so nobody is getting any yet." : "Phone alerts aren't switched on for the team yet. An owner can turn them on from here."}
          {st.admin && <button type="button" className="crm-btn" disabled={busy} onClick={() => send({ teamPush: true })}>Turn on for the team</button>}
        </p>
      )}
      {st.on && st.topic ? (
        <>
          <p><b>Yours are on.</b> To get them, install the free ntfy app on your phone and subscribe to this topic. If you already follow it, there's nothing to do.</p>
          <p className="alerts-topic"><code>{st.topic}</code><button type="button" className="crm-btn" onClick={() => copy(st.topic!)}>{copied ? "Copied" : "Copy topic"}</button><a className="crm-btn" href={`https://ntfy.sh/${st.topic}`} target="_blank" rel="noreferrer">Open in ntfy</a></p>
          <p className="alerts-fine">New things only, weekdays 8am to 7pm, at most one push every three hours. A push names the brand and creator, never an amount. Anyone with the topic can read them, so keep it to yourself.</p>
          <p className="alerts-acts">
            <button type="button" className="crm-btn crm-btn-quiet" disabled={busy} onClick={() => send({ push: false })}>Turn mine off</button>
            <button type="button" className="crm-btn crm-btn-quiet" disabled={busy} onClick={() => { if (window.confirm("Make a new topic? Your phone stops getting alerts until you subscribe to the new one.")) send({ topic: "new" }); }}>Make a new topic</button>
            {st.admin && st.team && <button type="button" className="crm-btn crm-btn-quiet" disabled={busy} onClick={() => send({ teamPush: false })}>Turn off for the team</button>}
          </p>
        </>
      ) : (
        <>
          <p>Get a push on your phone when something new needs you. Weekdays 8am to 7pm, at most one every three hours, names only.</p>
          <p className="alerts-acts">
            <button type="button" className="crm-btn crm-btn-blue" disabled={busy} onClick={() => send({ push: true })}>Turn mine on</button>
            {st.admin && st.team && <button type="button" className="crm-btn crm-btn-quiet" disabled={busy} onClick={() => send({ teamPush: false })}>Turn off for the team</button>}
          </p>
        </>
      )}
      {msg && <p className="alerts-err" role="alert">{msg}</p>}
    </div>
  );
}
