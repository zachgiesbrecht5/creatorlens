"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { STAGES, STAGE_LABEL, money, day, type DealView, type Person, type CreatorLite, type Stage } from "@/lib/crm-format";

type Detail = { events: { id: string; source: string; kind: string; status: string; summary: string; url: string | null; at: string }[]; calls: { id: string; title: string; starts_at: string; notes_url: string | null }[]; threads: { thread_id: string; subject: string; messages: number; url: string | null; counterpart: string | null }[] };
/** A date field. Empty ones stay blank until they're focused, so a deal with four dates to fill doesn't shout "mm/dd/yyyy" four times. */
const DateIn = ({ value, onChange }: { value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void }) => <input type="date" value={value} onChange={onChange} data-empty={value ? undefined : ""} />;
const post = (body: unknown) => fetch("/api/crm/deal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, ...(await r.json().catch(() => ({}))) }));

/** One deal: where it stands, the money, the four dates that move it. The rest is a fold away. */
export function DealDrawer({ deal, others, people, admin, onClose, onChanged }: { deal: DealView; others: DealView[]; people: Person[]; admin: boolean; onClose: () => void; onChanged: () => void }) {
  const start = useMemo(() => ({
    brand: deal.brand, deliverables: deal.deliverables || "", usage: deal.usage || "", notes: deal.notes || "", due_at: deal.due_at || "", go_live_at: deal.go_live_at || "", live_at: deal.live_at || "", live_url: deal.live_url || "",
    invoice_sent_at: deal.invoice_sent_at || "", payment_due_at: deal.payment_due_at || "", net_terms: deal.net_terms == null ? "" : String(deal.net_terms), brand_paid_at: deal.brand_paid_at || "", paid_at: deal.paid_at || "",
    owner_id: deal.ownerId || "", currency: deal.currency, brand_rate: deal.rate == null ? "" : String(deal.rate), fee: deal.fee == null ? "" : String(deal.fee), commission: deal.commission == null ? "" : String(deal.commission),
    contract_signed: deal.booked_at ? new Date(deal.booked_at).toLocaleDateString("en-CA") : "",
  }), [deal]);
  const [f, setF] = useState(start); useEffect(() => setF(start), [start]);
  const [stage, setStage] = useState<Stage>(deal.stage); useEffect(() => setStage(deal.stage), [deal.stage]);
  const [detail, setDetail] = useState<Detail | null>(null); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [mergeInto, setMergeInto] = useState("");
  useEffect(() => { setDetail(null); setMsg(null); fetch(`/api/crm/deal?id=${deal.id}`).then((r) => (r.ok ? r.json() : null)).then(setDetail).catch(() => {}); }, [deal.id]);
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; document.addEventListener("keydown", esc); return () => document.removeEventListener("keydown", esc); }, [onClose]);
  const set = (k: keyof typeof start) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  const dirty = (Object.keys(start) as (keyof typeof start)[]).filter((k) => f[k] !== start[k]);

  async function save() {
    setBusy(true); setMsg(null);
    const r = await post({ id: deal.id, ...Object.fromEntries(dirty.map((k) => [k, f[k]])) });
    setBusy(false);
    if (!r.ok) { setMsg(r.error || "Couldn't save. Try again."); return; }
    onChanged();
  }
  async function move(s: Stage) {
    if (s === stage || busy) return;
    if (s === "lost") return lose();
    setBusy(true); setMsg(null);
    const r = await post({ id: deal.id, stage: s });
    setBusy(false);
    if (!r.ok) { setMsg(r.error || "Couldn't move it. Try again."); return; }
    setStage(r.stage || s); if (r.note) setMsg(r.note);
    onChanged();
  }
  async function merge() {
    if (!mergeInto) return;
    setBusy(true); const r = await post({ id: deal.id, action: "merge", intoId: mergeInto }); setBusy(false);
    if (!r.ok) { setMsg(r.error || "Couldn't merge. Try again."); return; }
    onChanged(); onClose();
  }
  async function remove() {
    if (!window.confirm(`Remove ${deal.brandShort} x ${deal.creatorFirst}? For rows that were never a real deal. The trackers aren't touched.`)) return;
    setBusy(true); const r = await post({ id: deal.id, action: "remove" }); setBusy(false);
    if (r.ok) { onChanged(); onClose(); } else setMsg(r.error || "Couldn't remove it.");
  }
  async function lose() {
    const why = window.prompt(`${deal.brandShort} x ${deal.creatorFirst} fell through. Why? (optional)`, "");
    if (why === null) return;
    setBusy(true); const r = await post({ id: deal.id, stage: "lost", lost_reason: why.trim() || "" }); setBusy(false);
    if (!r.ok) { setMsg(r.error || "Couldn't mark it lost."); return; }
    onChanged();
    if (r.stage === "lost") onClose(); else { setStage(r.stage); if (r.note) setMsg(r.note); }
  }
  const logged = detail ? detail.events.length + detail.calls.length + detail.threads.length : 0;
  return (
    <>
      <div className="drawer-veil" onClick={onClose} aria-hidden />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`${deal.brandShort} for ${deal.creatorName}`}>
        <div className="drawer-head">
          <div>
            <h3>{deal.brandShort}</h3>
            <p><Link href={`/crm/creators/${deal.creatorId}`}>{deal.creatorName}</Link>{deal.title ? `, ${deal.title}` : ""}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        {msg && <div className="drawer-msg" role="status">{msg}</div>}

        <div className="drawer-sec fields">
          <label className="wide">Stage
            <select value={stage} disabled={busy} onChange={(e) => move(e.target.value as Stage)}>
              {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
              <option value="lost">{stage === "lost" && deal.lost_reason ? `Lost: ${deal.lost_reason === "Removed" ? "removed" : deal.lost_reason}` : "Lost"}</option>
            </select>
          </label>
        </div>
        <div className="drawer-sec fields three">
          <label>Brand pays<input className="num" inputMode="decimal" value={f.brand_rate} onChange={set("brand_rate")} /></label>
          <label>{deal.creatorFirst} gets<input className="num" inputMode="decimal" value={f.fee} onChange={set("fee")} /></label>
          <label>Rootfor keeps<input className="num" inputMode="decimal" value={f.commission} onChange={set("commission")} /></label>
        </div>
        <div className="drawer-sec fields">
          <label>Contract signed<DateIn value={f.contract_signed} onChange={set("contract_signed")} />{deal.uncounted && !f.contract_signed && <small>Not on the leaderboard until this is set</small>}</label>
          <label>Content due<DateIn value={f.due_at} onChange={set("due_at")} /></label>
          <label>Invoice sent<DateIn value={f.invoice_sent_at} onChange={set("invoice_sent_at")} /></label>
          <label>Payment expected<DateIn value={f.payment_due_at} onChange={set("payment_due_at")} /></label>
          <label className="wide">Deliverables<textarea value={f.deliverables} onChange={set("deliverables")} /></label>
        </div>

        <details className="fold">
          <summary>More</summary>
          <div className="fields">
            <label>Planned to post<DateIn value={f.go_live_at} onChange={set("go_live_at")} /></label>
            <label>Went live<DateIn value={f.live_at} onChange={set("live_at")} /></label>
            <label>Brand paid<DateIn value={f.brand_paid_at} onChange={set("brand_paid_at")} /></label>
            <label>{deal.creatorFirst} paid<DateIn value={f.paid_at} onChange={set("paid_at")} /></label>
            <label>Net terms, days<input className="num" inputMode="numeric" value={f.net_terms} onChange={set("net_terms")} /></label>
            <label>Currency<select value={f.currency} onChange={set("currency")}><option>USD</option><option>CAD</option></select></label>
            <label className="wide">Post link<input value={f.live_url} onChange={set("live_url")} /></label>
            <label className="wide">Usage and exclusivity<textarea value={f.usage} onChange={set("usage")} /></label>
            <label className="wide">Notes<textarea value={f.notes} onChange={set("notes")} /></label>
            <label>Owner<select value={f.owner_id} onChange={set("owner_id")} disabled={!admin}>{!f.owner_id && <option value="">Nobody yet</option>}{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label>Brand as written<input value={f.brand} onChange={set("brand")} /></label>
          </div>
        </details>

        <details className="fold">
          <summary>History{logged > 0 && <span>{logged}</span>}</summary>
          {!detail ? <p className="muted">Loading…</p> : (
            <ul className="log">
              {deal.thread_url && <li><time>Email</time><span><a href={deal.thread_url} target="_blank" rel="noreferrer">Open the thread</a></span></li>}
              {deal.live_url && <li><time>Post</time><span><a href={deal.live_url} target="_blank" rel="noreferrer">Open the post</a></span></li>}
              {detail.threads.map((t) => <li key={t.thread_id}><time>{t.messages} msg</time><span>{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.subject || "Thread"}</a> : t.subject}{t.counterpart ? ` (${t.counterpart})` : ""}</span></li>)}
              {detail.calls.map((c) => <li key={c.id}><time>{day(c.starts_at)}</time><span>Call: {c.title}{c.notes_url ? <> <a href={c.notes_url} target="_blank" rel="noreferrer">notes</a></> : null}</span></li>)}
              {detail.events.map((e) => <li key={e.id}><time>{day(e.at)}</time><span>{e.summary}{e.url ? <> <a href={e.url} target="_blank" rel="noreferrer">{e.source === "scan" ? "post" : "open"}</a></> : null}</span></li>)}
            </ul>
          )}
          {(deal.sources.length > 0 || deal.ledger_status) && <p className="muted" style={{ marginTop: 8 }}>{deal.sources.length ? `From ${deal.sources.join(", ")}. ` : ""}{deal.ledger_status ? `Payment tracker says "${deal.ledger_status}".` : ""}</p>}
        </details>

        <details className="fold">
          <summary>Merge or remove</summary>
          {others.length > 0 && (
            <div className="acts">
              <select value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} aria-label="Same deal as">
                <option value="">Same deal as…</option>
                {others.map((o) => <option key={o.id} value={o.id}>{o.brandShort}{o.title ? `, ${o.title}` : ""}{o.rate ? `, ${money(o.rate, o.currency)}` : ""} ({STAGE_LABEL[o.stage].toLowerCase()})</option>)}
              </select>
              <button type="button" className="crm-btn" disabled={!mergeInto || busy} onClick={merge}>Merge</button>
            </div>
          )}
          <div className="acts">
            {deal.lost_reason !== "Removed" ? <button type="button" className="crm-btn danger" disabled={busy} onClick={remove}>Remove from the board</button> : <span className="muted">Already removed. Pick a stage above to bring it back.</span>}
          </div>
        </details>

        {dirty.length > 0 ? (
          <div className="save-bar">
            <button type="button" className="crm-btn crm-btn-main" disabled={busy} onClick={save}>Save</button>
            <button type="button" className="crm-btn crm-btn-quiet" disabled={busy} onClick={() => setF(start)}>Undo</button>
          </div>
        ) : <div className="drawer-end" />}
      </aside>
    </>
  );
}

/** A deal typed in by hand, for the ones that never touch email. */
export function NewDeal({ creators, onClose, onMade }: { creators: CreatorLite[]; onClose: () => void; onMade: (id: string) => void }) {
  const [f, setF] = useState({ rosterCreatorId: "", brand: "", stage: "negotiating", brand_rate: "", due_at: "", deliverables: "", contract_signed: "" });
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((s) => ({ ...s, [k]: e.target.value }));
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; document.addEventListener("keydown", esc); return () => document.removeEventListener("keydown", esc); }, [onClose]);
  async function add() {
    setBusy(true); setMsg(null);
    const r = await post({ ...f, brand_rate: f.brand_rate || undefined, due_at: f.due_at || undefined, deliverables: f.deliverables || undefined, contract_signed: f.contract_signed || undefined });
    setBusy(false);
    if (!r.ok) { setMsg(r.error || "Couldn't add it. Try again."); return; }
    onMade(r.id);
  }
  return (
    <>
      <div className="drawer-veil" onClick={onClose} aria-hidden />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="New deal">
        <div className="drawer-head"><div><h3>New deal</h3></div><button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button></div>
        {msg && <div className="drawer-msg" role="status">{msg}</div>}
        <div className="drawer-sec fields">
          <label>Creator<select value={f.rosterCreatorId} onChange={set("rosterCreatorId")}><option value="">Pick one</option>{creators.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>Brand<input value={f.brand} onChange={set("brand")} /></label>
          <label>Stage<select value={f.stage} onChange={set("stage")}><option value="negotiating">Negotiating</option><option value="booked">Booked</option><option value="production">In production</option></select></label>
          <label>Brand pays<input className="num" inputMode="decimal" value={f.brand_rate} onChange={set("brand_rate")} /></label>
          <label>Content due<DateIn value={f.due_at} onChange={set("due_at")} /></label>
          <label>Contract signed<DateIn value={f.contract_signed} onChange={set("contract_signed")} /></label>
          <label className="wide">Deliverables<textarea value={f.deliverables} onChange={set("deliverables")} /></label>
        </div>
        <div className="save-bar">
          <button type="button" className="crm-btn crm-btn-main" disabled={busy || !f.rosterCreatorId || !f.brand.trim()} onClick={add}>Add deal</button>
          <button type="button" className="crm-btn crm-btn-quiet" onClick={onClose}>Cancel</button>
        </div>
      </aside>
    </>
  );
}
