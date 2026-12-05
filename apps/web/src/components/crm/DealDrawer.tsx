"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { STAGES, STAGE_LABEL, STAGE_HINT, money, day, type DealView, type Person, type CreatorLite, type Stage } from "@/lib/crm-format";
import { Face, Mark } from "./bits";

type Detail = { events: { id: string; source: string; kind: string; status: string; summary: string; url: string | null; at: string }[]; calls: { id: string; title: string; starts_at: string; notes_url: string | null }[]; threads: { thread_id: string; subject: string; messages: number; url: string | null; counterpart: string | null }[] };
const post = (body: unknown) => fetch("/api/crm/deal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, ...(await r.json().catch(() => ({}))) }));

/** One deal, as the long receipt: where it stands, the money, the dates, and everything that has happened to it. */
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
    if (!window.confirm(`Take ${deal.brandShort} x ${deal.creatorFirst} off the board? Use this for a row that was never a real deal. Nothing changes in the trackers.`)) return;
    setBusy(true); const r = await post({ id: deal.id, action: "remove" }); setBusy(false);
    if (r.ok) { onChanged(); onClose(); } else setMsg(r.error || "Couldn't remove it.");
  }
  async function lose() {
    const why = window.prompt(`${deal.brandShort} x ${deal.creatorFirst} fell through. What happened? (optional)`, "");
    if (why === null) return;
    setBusy(true); const r = await post({ id: deal.id, stage: "lost", lost_reason: why.trim() || "" }); setBusy(false);
    if (!r.ok) { setMsg(r.error || "Couldn't mark it lost."); return; }
    onChanged();
    if (r.stage === "lost") onClose(); else { setStage(r.stage); if (r.note) setMsg(r.note); }
  }
  const at = STAGES.indexOf(stage);
  const rate = Number(f.brand_rate || 0), fee = Number(f.fee || 0);
  return (
    <>
      <div className="drawer-veil" onClick={onClose} aria-hidden />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`${deal.brandShort} for ${deal.creatorName}`}>
        <div className="drawer-head">
          <span className="slip-brand" style={{ paddingTop: 4 }}><Mark domain={deal.domain} name={deal.brandShort} /></span>
          <div style={{ minWidth: 0 }}>
            <h3>{deal.brandShort}</h3>
            <p><Link href={`/crm/creators/${deal.creatorId}`} style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>{deal.creatorName}</Link>{deal.title ? `, ${deal.title}` : ""}</p>
          </div>
          <button type="button" className="x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="drawer-sec">
          <div className="track" role="group" aria-label="Stage">
            {STAGES.map((s, i) => <button key={s} type="button" data-on={stage === "lost" ? undefined : i < at ? "past" : i === at ? "now" : undefined} title={STAGE_HINT[s]} disabled={busy} onClick={() => move(s)}>{STAGE_LABEL[s]}</button>)}
          </div>
          <div className="track-note">{stage === "lost" ? `${deal.lost_reason === "Removed" ? "Taken off the board" : `Lost${deal.lost_reason ? `: ${deal.lost_reason}` : ""}`}. Pick a stage to bring it back.` : STAGE_HINT[stage]}{deal.ledger_status ? `. Payment tracker: "${deal.ledger_status}"` : ""}</div>
        </div>
        {msg && <div className="drawer-msg" role="status">{msg}</div>}

        <div className="drawer-sec">
          <table className="till"><tbody>
            <tr><td className="lbl">Brand pays</td><td><input className="n" inputMode="decimal" value={f.brand_rate} onChange={set("brand_rate")} aria-label="Brand pays" /></td></tr>
            <tr><td className="lbl">{deal.creatorFirst} gets</td><td><input className="n" inputMode="decimal" value={f.fee} onChange={set("fee")} aria-label="Creator gets" /></td></tr>
            <tr><td className="lbl">Rootfor keeps</td><td><input className="n" inputMode="decimal" value={f.commission} onChange={set("commission")} aria-label="Rootfor keeps" /></td></tr>
            <tr className="sum"><td>Total</td><td>{rate ? money(rate, f.currency, true) : "to be set"}{rate && fee ? <span style={{ fontWeight: 400, fontSize: 11, color: "var(--pencil)" }}>{`  ${Math.round(((rate - fee) / rate) * 100)}% kept`}</span> : null}</td></tr>
          </tbody></table>
        </div>

        <div className="drawer-sec">
          <div className="fields">
            <label className="wide">Contract signed<input type="date" value={f.contract_signed} onChange={set("contract_signed")} /><small>{deal.uncounted && !f.contract_signed ? "No signing date yet, so the leaderboard isn't counting this deal. It fills in when the signed contract comes through email, or type it here." : "The day this deal counts as booked. Filled in from the signed contract when it comes through email; type it if it was signed somewhere else."}</small></label>
            <label>Content due<input type="date" value={f.due_at} onChange={set("due_at")} /></label>
            <label>Planned to post<input type="date" value={f.go_live_at} onChange={set("go_live_at")} /></label>
            <label>Went live<input type="date" value={f.live_at} onChange={set("live_at")} /></label>
            <label>Invoice sent<input type="date" value={f.invoice_sent_at} onChange={set("invoice_sent_at")} /></label>
            <label>Net terms, days<input className="n" inputMode="numeric" value={f.net_terms} onChange={set("net_terms")} /></label>
            <label>Payment expected<input type="date" value={f.payment_due_at} onChange={set("payment_due_at")} /></label>
            <label>Brand paid<input type="date" value={f.brand_paid_at} onChange={set("brand_paid_at")} /></label>
            <label>{deal.creatorFirst} paid<input type="date" value={f.paid_at} onChange={set("paid_at")} /></label>
            <label className="wide">Post link<input value={f.live_url} onChange={set("live_url")} placeholder="Filled in when the scanner finds the post" /></label>
            <label className="wide">Deliverables<textarea value={f.deliverables} onChange={set("deliverables")} /></label>
            <label className="wide">Usage and exclusivity<textarea value={f.usage} onChange={set("usage")} style={{ minHeight: 44 }} /></label>
            <label className="wide">Notes<textarea value={f.notes} onChange={set("notes")} style={{ minHeight: 44 }} /></label>
            <label>Whose deal<select value={f.owner_id} onChange={set("owner_id")} disabled={!admin}>{!f.owner_id && <option value="">nobody yet</option>}{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label>Currency<select value={f.currency} onChange={set("currency")}><option>USD</option><option>CAD</option></select></label>
            <label className="wide">Brand as written<input value={f.brand} onChange={set("brand")} /></label>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center" }}>
            <button type="button" className="btn-ink" disabled={!dirty.length || busy} onClick={save}>Save changes</button>
            {dirty.length > 0 && <button type="button" className="btn-line" onClick={() => setF(start)}>Undo</button>}
          </div>
        </div>

        <div className="drawer-sec">
          <h4>Where this came from</h4>
          <div className="chips">{deal.sources.length ? deal.sources.map((s) => <span key={s} className="chip">{s}</span>) : <span className="chip">No source linked</span>}{deal.accepted_at && !deal.booked_at && <span className="chip">said yes {day(deal.accepted_at)}</span>}{deal.booked_at && <span className="chip">contract signed {day(deal.booked_at)}</span>}{deal.live_url && <a className="chip" href={deal.live_url} target="_blank" rel="noreferrer">the post</a>}{deal.thread_url && <a className="chip" href={deal.thread_url} target="_blank" rel="noreferrer">email thread</a>}</div>
          {detail?.threads?.length ? <ul className="log" style={{ marginTop: 8 }}>{detail.threads.map((t) => <li key={t.thread_id}><time>{t.messages} msg</time><span>{t.url ? <a href={t.url} target="_blank" rel="noreferrer">{t.subject || "Thread"}</a> : t.subject}{t.counterpart ? ` (${t.counterpart})` : ""}</span></li>)}</ul> : null}
        </div>

        <div className="drawer-sec">
          <h4>What's happened</h4>
          {!detail ? <p className="track-note">Loading…</p> : !detail.events.length && !detail.calls.length ? <p className="track-note">Nothing logged yet. Emails, payments, the post going live and edits made here all land in this list.</p> : (
            <ul className="log">
              {detail.calls.map((c) => <li key={c.id}><time>{day(c.starts_at)}</time><span>Call: {c.title}{c.notes_url ? <> <a href={c.notes_url} target="_blank" rel="noreferrer">notes</a></> : null}</span></li>)}
              {detail.events.map((e) => <li key={e.id}><time>{day(e.at)}</time><span>{e.summary}{e.url ? <> <a href={e.url} target="_blank" rel="noreferrer">{e.source === "scan" ? "post" : "open"}</a></> : null}</span></li>)}
            </ul>
          )}
        </div>

        <div className="drawer-foot">
          {others.length > 0 && (
            <span style={{ display: "flex", gap: 6, alignItems: "center", flex: "1 1 100%" }}>
              <select value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} aria-label="Same deal as" style={{ marginTop: 0 }}>
                <option value="">This is the same deal as…</option>
                {others.map((o) => <option key={o.id} value={o.id}>{o.brandShort}{o.title ? `, ${o.title}` : ""}{o.rate ? `, ${money(o.rate, o.currency)}` : ""} ({STAGE_LABEL[o.stage].toLowerCase()})</option>)}
              </select>
              <button type="button" className="btn-line" disabled={!mergeInto || busy} onClick={merge}>Merge</button>
            </span>
          )}
          {stage !== "lost" && <button type="button" className="btn-line danger" disabled={busy} onClick={lose}>Mark as lost</button>}
          {deal.lost_reason !== "Removed" && <button type="button" className="btn-line danger" disabled={busy} onClick={remove}>Not a real deal</button>}
          <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--pencil)" }}><Face src={deal.avatar} name={deal.creatorName} className="" />{deal.creatorName}</span>
        </div>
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
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Add a deal">
        <div className="drawer-head"><div><h3>Add a deal</h3><p>For the ones that never touch email. Offers you send and payments that land are picked up on their own.</p></div><button type="button" className="x" onClick={onClose} aria-label="Close">×</button></div>
        {msg && <div className="drawer-msg" role="status" style={{ marginTop: 12 }}>{msg}</div>}
        <div className="drawer-sec">
          <div className="fields">
            <label>Creator<select value={f.rosterCreatorId} onChange={set("rosterCreatorId")}><option value="">Pick one</option>{creators.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label>Brand<input value={f.brand} onChange={set("brand")} /></label>
            <label>Where it stands<select value={f.stage} onChange={set("stage")}><option value="negotiating">Negotiating</option><option value="booked">Booked</option><option value="production">In production</option></select></label>
            <label>Brand pays<input className="n" inputMode="decimal" value={f.brand_rate} onChange={set("brand_rate")} placeholder="6000" /></label>
            <label>Content due<input type="date" value={f.due_at} onChange={set("due_at")} /></label>
            <label>Contract signed<input type="date" value={f.contract_signed} onChange={set("contract_signed")} /></label>
            <label className="wide">Deliverables<textarea value={f.deliverables} onChange={set("deliverables")} /></label>
          </div>
        </div>
        <div className="drawer-foot"><button type="button" className="btn-ink" disabled={busy || !f.rosterCreatorId || !f.brand.trim()} onClick={add}>Add deal</button><button type="button" className="btn-line" onClick={onClose}>Cancel</button></div>
      </aside>
    </>
  );
}
