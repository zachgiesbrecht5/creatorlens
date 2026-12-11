"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { KEEP_LABEL, type Review } from "@/lib/crm-plan";

/** Owners choose the five creators getting extra attention. Up to five; none picked means the five booking least. */
export function QuietPick({ creators, picked }: { creators: { id: string; name: string }[]; picked: string[] }) {
  const router = useRouter();
  const [sel, setSel] = useState<string[]>(picked); const [busy, setBusy] = useState(false); const [open, setOpen] = useState(false);
  const changed = sel.slice().sort().join() !== picked.slice().sort().join();
  async function save(ids: string[]) {
    setBusy(true);
    const r = await fetch("/api/crm/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ quiet: ids }) }).catch(() => null);
    setBusy(false); if (r?.ok) { setOpen(false); router.refresh(); }
  }
  if (!open) return <button type="button" className="text-btn" onClick={() => setOpen(true)}>Choose</button>;
  return (
    <div className="pick">
      <div className="pick-list">
        {creators.map((c) => { const on = sel.includes(c.id); return (
          <label key={c.id} data-on={on ? "" : undefined}>
            <input type="checkbox" checked={on} disabled={!on && sel.length >= 5} onChange={() => setSel(on ? sel.filter((x) => x !== c.id) : [...sel, c.id])} />{c.name}
          </label>
        ); })}
      </div>
      <div className="acts">
        <button type="button" className="crm-btn crm-btn-main" disabled={busy || !changed} onClick={() => save(sel)}>Save</button>
        {picked.length > 0 && <button type="button" className="crm-btn crm-btn-quiet" disabled={busy} onClick={() => save([])}>Pick for me</button>}
        <button type="button" className="crm-btn crm-btn-quiet" onClick={() => { setSel(picked); setOpen(false); }}>Cancel</button>
      </div>
    </div>
  );
}

/** A creator's 90-day review: who to pitch them to, what sells them, and whether it's working. */
export function ReviewForm({ creatorId, first, review, quarter, objective }: { creatorId: string; first: string; review: Review; quarter: string; objective: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [f, setF] = useState({ brands: review.brands ?? "", points: review.points || "", rates: review.rates || "", outreach: review.outreach ?? "", quarter_usd: review.quarter_usd ?? "", keep: review.keep || "" });
  const at = review.reviewed_at ? new Date(review.reviewed_at) : null;
  const next = at ? new Date(at.getTime() + 90 * 864e5) : null; const due = !next || next.getTime() < Date.now();
  const d = (x: Date) => x.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  async function save() {
    setBusy(true); setErr("");
    const r = await fetch("/api/crm/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ review: { creatorId, ...f } }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr((await r?.json().catch(() => null))?.error || "Couldn't save. Try again."); return; }
    setOpen(false); router.refresh();
  }
  const on = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div>
      <h2>90-day review</h2>
      <div className="kv"><span>This quarter</span><b>{quarter}{objective ? ` of ${objective}` : ""}</b></div>
      {review.keep && <div className="kv"><span>Working together</span><b data-tone={review.keep === "no" ? "late" : undefined}>{KEEP_LABEL[review.keep]}</b></div>}
      {review.brands ? <div className="kv"><span>Target brands</span><b>{review.brands}</b></div> : null}
      {review.outreach ? <div className="kv"><span>Pitches a week</span><b>{review.outreach}</b></div> : null}
      {review.points && <p className="review-note">{review.points}</p>}
      <div className="kv"><span>{at ? `Reviewed ${d(at)}` : "Not reviewed yet"}</span>{!open && <button type="button" className="text-btn" data-due={due ? "" : undefined} onClick={() => setOpen(true)}>{due ? "Review now" : "Edit"}</button>}</div>
      {open && (
        <div className="fields review-form">
          <label>Target brands<input inputMode="numeric" placeholder="30 to 50" value={String(f.brands)} onChange={on("brands")} /></label>
          <label>Pitches a week<input inputMode="numeric" value={String(f.outreach)} onChange={on("outreach")} /></label>
          <label className="wide">Three strongest selling points<textarea rows={3} value={f.points} onChange={on("points")} placeholder={`What makes brands want ${first}`} /></label>
          <label className="wide">Rate strategy<input value={f.rates} onChange={on("rates")} /></label>
          <label>Quarter goal, USD<input inputMode="numeric" value={String(f.quarter_usd)} onChange={on("quarter_usd")} /></label>
          <label>Working together?<select value={f.keep} onChange={on("keep")}><option value="">Not decided</option><option value="yes">{KEEP_LABEL.yes}</option><option value="watch">{KEEP_LABEL.watch}</option><option value="no">{KEEP_LABEL.no}</option></select></label>
          <div className="wide acts">
            <button type="button" className="crm-btn crm-btn-main" disabled={busy} onClick={save}>Save review</button>
            <button type="button" className="crm-btn crm-btn-quiet" onClick={() => setOpen(false)}>Cancel</button>
            {err && <span className="alerts-err">{err}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
