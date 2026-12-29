"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { KIND_LABEL, PLAY_KINDS, type Person } from "@/lib/crm-format";

/** Something the rules can't know about: a tip from a call, a name someone passed on. */
export function AddPlay({ creators, people, me, today }: { creators: { id: string; name: string }[]; people: Person[]; me: string; today: string }) {
  const router = useRouter(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const blank = { kind: "recover", brand: "", title: "", creator: "", due_on: today, owner_id: me, why: "" }; const [f, setF] = useState(blank);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  if (!open) return <button type="button" className="crm-btn" onClick={() => setOpen(true)}>Add a line</button>;
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    const r = await fetch("/api/crm/play", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ add: f }) }).then(async (x) => ({ ok: x.ok, j: await x.json().catch(() => ({})) })).catch(() => ({ ok: false, j: {} as any }));
    setBusy(false); if (!r.ok) { setErr(r.j.error || "Couldn't save. Try again."); return; } setF(blank); setOpen(false); router.refresh();
  }
  return (
    <form className="play-add fields" onSubmit={save}>
      <label className="wide">What to do<input required value={f.title} onChange={set("title")} placeholder="Ask Northwind about spring" /></label>
      <label>Brand<input required value={f.brand} onChange={set("brand")} /></label>
      <label>Creator<select required value={f.creator} onChange={set("creator")}><option value="">Pick one</option>{creators.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Whose is it<select value={f.owner_id} onChange={set("owner_id")}>{people.map((p) => <option key={p.id} value={p.id}>{p.first}</option>)}</select></label>
      <label>Do it by<input type="date" required value={f.due_on} onChange={set("due_on")} /></label>
      <label>Kind<select value={f.kind} onChange={set("kind")}>{PLAY_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
      <label className="wide">Why now<input value={f.why} onChange={set("why")} /></label>
      <div className="wide acts"><button className="crm-btn crm-btn-main" disabled={busy}>Add</button><button type="button" className="crm-btn crm-btn-quiet" onClick={() => setOpen(false)}>Cancel</button>{err && <span className="score-err" role="alert">{err}</span>}</div>
    </form>
  );
}
