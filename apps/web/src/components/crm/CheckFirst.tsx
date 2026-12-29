"use client";
import { useState } from "react";

type Line = { level: "stop" | "look"; code: string; text: string; url?: string | null };
/** Before a new email goes out: who's already talking to them, what's closed, whether the address is good. */
export function CheckFirst({ creators }: { creators: { id: string; name: string }[] }) {
  const [f, setF] = useState({ creator: "", brand: "", email: "" }); const [busy, setBusy] = useState(false); const [r, setR] = useState<{ level: string; lines: Line[]; brand: string } | null>(null); const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF((x) => ({ ...x, [k]: e.target.value })); setR(null); };
  async function go(e: React.FormEvent) {
    e.preventDefault(); if (!f.brand.trim()) return; setBusy(true); setErr("");
    const res = await fetch("/api/crm/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(f) }).then(async (x) => ({ ok: x.ok, j: await x.json().catch(() => ({})) })).catch(() => ({ ok: false, j: {} as any }));
    setBusy(false); if (!res.ok) { setErr(res.j.error || "Couldn't check. Try again."); return; } setR({ ...res.j, brand: f.brand.trim() });
  }
  return (
    <div className="check">
      <form onSubmit={go}>
        <input className="crm-in" placeholder="Brand" aria-label="Brand" value={f.brand} onChange={set("brand")} />
        <select className="crm-sel" aria-label="Creator" value={f.creator} onChange={set("creator")}><option value="">Any creator</option>{creators.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <input className="crm-in" placeholder="Their email (optional)" aria-label="Their email" type="text" inputMode="email" value={f.email} onChange={set("email")} />
        <button className="crm-btn" disabled={busy || !f.brand.trim()}>{busy ? "Checking" : "Check"}</button>
      </form>
      {err && <p className="score-err" role="alert">{err}</p>}
      {r && (
        <div className="check-out" role="status" data-level={r.level}>
          <b>{r.level === "clear" ? `Nothing on file against writing to ${r.brand}` : r.level === "stop" ? "Don't send this one as it is" : "Read this first"}</b>
          {r.lines.length > 0 && <ul>{r.lines.map((l, i) => <li key={i}><i className="dot" data-sev={l.level === "stop" ? 3 : 2} aria-hidden />{l.url ? <a href={l.url} target="_blank" rel="noreferrer">{l.text}</a> : <span>{l.text}</span>}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}
