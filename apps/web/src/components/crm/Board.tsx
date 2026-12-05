"use client";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { STAGES, STAGE_LABEL, money, moneyShort, monthName, type DealView, type PendingView, type Person, type CreatorLite, type Stage } from "@/lib/crm-format";
import { Face, Mark, Stamp } from "./bits";
import { DealDrawer, NewDeal } from "./DealDrawer";

export type Lcd = { week: { n: number; sum: string }; out: { sum: string; late: number }; owed: { sum: string; n: number }; month: { label: string; n: number; goal: number | null } };
const EMPTY: Partial<Record<Stage, string>> = {
  negotiating: "Offers you send land here on their own.", booked: "A signed contract books a deal.", production: "Booked deals move here as content gets made.",
  live: "Posts the scanner finds, waiting on an invoice.", invoiced: "Nothing out with brands.", paid: "No payouts owed.", paid_out: "Finished deals collect here.", lost: "Nothing has fallen through.",
};
const tone = (d: DealView) => (d.flag?.tone === "late" ? 0 : d.flag?.tone === "soon" ? 1 : 2);
const when = (d: DealView) => (d.stage === "invoiced" ? d.payment_due_at : d.stage === "paid_out" ? d.paid_at : d.stage === "lost" ? d.last_activity_at || d.created_at : d.due_at) || d.project_month || d.created_at;

export function Board({ deals: d0, pending: p0, people, creators, me, lcd }: { deals: DealView[]; pending: PendingView[]; people: Person[]; creators: CreatorLite[]; me: { id: string; admin: boolean }; lcd: Lcd }) {
  const router = useRouter(); const path = usePathname(); const params = useSearchParams();
  const [deals, setDeals] = useState(d0); useEffect(() => setDeals(d0), [d0]);
  const [pending, setPending] = useState(p0); useEffect(() => setPending(p0), [p0]);
  const [creator, setCreator] = useState(""); const [owner, setOwner] = useState(""); const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(params.get("deal")); const [adding, setAdding] = useState(false); const [older, setOlder] = useState(false); const [showLost, setShowLost] = useState(false);
  const [ran, setRan] = useState(true); useEffect(() => { const t = setTimeout(() => setRan(false), 1600); return () => clearTimeout(t); }, []);
  useEffect(() => { const id = params.get("deal"); if (id) setOpenId(id); }, [params]);
  const close = () => { setOpenId(null); if (params.get("deal")) router.replace(path, { scroll: false }); };
  const refresh = () => router.refresh();

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return deals.filter((d) => (!creator || d.creatorId === creator) && (!owner || d.ownerId === owner) && (!needle || `${d.brand} ${d.creatorName} ${d.title || ""}`.toLowerCase().includes(needle)));
  }, [deals, creator, owner, q]);
  const lostCount = shown.filter((d) => d.stage === "lost").length;
  const newestFirst = (stage: Stage) => stage === "paid_out" || stage === "lost";
  const cols = (showLost && lostCount ? [...STAGES, "lost" as Stage] : STAGES).map((stage) => {
    const all = shown.filter((d) => d.stage === stage).sort((a, b) => tone(a) - tone(b) || (newestFirst(stage) ? String(when(b)).localeCompare(String(when(a))) : String(when(a)).localeCompare(String(when(b)))));
    const cut = stage === "paid_out" && !older ? 6 : stage === "paid_out" ? 80 : 60;
    return { stage, all, items: all.slice(0, cut), sum: all.reduce((s, d) => s + (d.rate || 0), 0), led: all.some((d) => d.flag?.tone === "late") ? "late" : all.some((d) => d.flag?.tone === "soon") ? "soon" : all.length ? "ok" : undefined };
  });
  const open = openId ? deals.find((d) => d.id === openId) || null : null;
  const hasDrafts = pending.length > 0;
  const withDeals = new Set(deals.map((d) => d.creatorId));

  return (
    <>
      <div className="desk">
        <div className="desk-in" style={{ ["--cols" as string]: cols.length + (hasDrafts ? 1 : 0) }}>
          <div className="machine">
            <div className="machine-face">
              <span className="machine-brand">Sponsorprint</span>
              <div className="lcd" role="status" aria-label="Totals">
                <div><span>BOOKED THIS WEEK</span><b>{lcd.week.n}{lcd.week.n ? `  ${lcd.week.sum}` : ""}</b></div>
                <div><span>OUT WITH BRANDS</span><b>{lcd.out.sum}</b>{lcd.out.late > 0 && <em>{lcd.out.late} LATE</em>}</div>
                <div><span>OWED TO CREATORS</span><b>{lcd.owed.n ? lcd.owed.sum : "0"}</b></div>
                <div><span>{lcd.month.label.toUpperCase()}</span><b>{lcd.month.n} BOOKED{lcd.month.goal ? ` OF ${lcd.month.goal}` : ""}</b></div>
              </div>
              <div className="machine-tools">
                <input className="crm-in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a brand or creator" aria-label="Find a brand or creator" style={{ width: 190 }} />
                <select className="crm-sel" value={creator} onChange={(e) => setCreator(e.target.value)} aria-label="Creator">
                  <option value="">Every creator</option>
                  {creators.filter((c) => withDeals.has(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                {me.admin && <select className="crm-sel" value={owner} onChange={(e) => setOwner(e.target.value)} aria-label="Whose deals"><option value="">Everyone's</option>{people.map((p) => <option key={p.id} value={p.id}>{p.first}'s</option>)}</select>}
                {lostCount > 0 && <button type="button" className="crm-btn crm-btn-quiet" aria-pressed={showLost} onClick={() => setShowLost((v) => !v)}>{showLost ? "Hide lost" : `Lost (${lostCount})`}</button>}
                <button type="button" className="crm-btn crm-btn-blue" onClick={() => setAdding(true)}>Add a deal</button>
              </div>
            </div>
            <div className="slots">
              {hasDrafts && <div className="slot" id="from-inbox"><div className="slot-top"><i className="led" data-tone="soon" /><span className="slot-name">From the inbox</span><span className="slot-n">{pending.length}</span></div><div className="slot-mouth" /></div>}
              {cols.map((c) => (
                <div className="slot" key={c.stage}>
                  <div className="slot-top"><i className="led" data-tone={c.stage === "lost" ? undefined : c.led} /><span className="slot-name">{STAGE_LABEL[c.stage]}</span><span className="slot-n">{c.all.length}</span>{c.sum > 0 && c.stage !== "lost" && <span className="slot-sum">{moneyShort(c.sum)}</span>}</div>
                  <div className="slot-mouth" />
                </div>
              ))}
            </div>
          </div>
          <div className="feed" data-run={ran ? 1 : 0}>
            {hasDrafts && <div className="col">{pending.map((e) => <Draft key={e.id} e={e} creators={creators} deals={deals} onDone={(id) => { setPending((l) => l.filter((x) => x.id !== id)); refresh(); }} />)}</div>}
            {cols.map((c, ci) => (
              <div className="col" key={c.stage}>
                {c.items.map((d, i) => <Slip key={d.id} d={d} i={i} c={ci} on={d.id === openId} showOwner={me.admin} onOpen={setOpenId} />)}
                {!c.all.length && <div className="col-empty">{q || creator || owner ? "Nothing here for that filter." : EMPTY[c.stage]}</div>}
                {c.all.length > c.items.length && <button type="button" className="col-more" onClick={() => setOlder(true)}>Show all {c.all.length}</button>}
                {c.stage === "paid_out" && older && c.all.length > 6 && <button type="button" className="col-more" onClick={() => setOlder(false)}>Show the latest 6</button>}
              </div>
            ))}
          </div>
        </div>
      </div>
      {open && <DealDrawer deal={open} others={deals.filter((d) => d.creatorId === open.creatorId && d.id !== open.id && d.stage !== "lost")} people={people} admin={me.admin} onClose={close} onChanged={refresh} />}
      {adding && <NewDeal creators={creators} onClose={() => setAdding(false)} onMade={(id) => { setAdding(false); refresh(); setOpenId(id); }} />}
    </>
  );
}

function Slip({ d, i, c, on, showOwner, onOpen }: { d: DealView; i: number; c: number; on: boolean; showOwner: boolean; onOpen: (id: string) => void }) {
  return (
    <button type="button" className="slip" data-stage={d.stage} style={{ ["--i" as string]: Math.min(i, 7), ["--c" as string]: c }} aria-pressed={on} onClick={() => onOpen(d.id)}>
      <span className="slip-brand"><Mark domain={d.domain} name={d.brandShort} /><b>{d.brandShort}</b></span>
      <span className="slip-who"><Face src={d.avatar} name={d.creatorName} />{d.creatorFirst}<span className="num">{monthName(d.project_month) || ""}</span></span>
      {d.deliverables && <span className="slip-line">{d.deliverables}</span>}
      <span className="slip-total"><span>TOTAL</span><b>{d.rate != null ? money(d.rate, d.currency, true) : "to be set"}</b></span>
      <span className="slip-foot">
        {d.stage === "lost" ? <span>{d.lost_reason === "Removed" ? "taken off the board" : d.lost_reason || "didn't happen"}</span> : d.flag?.tone === "late" ? <Stamp tone="late">{d.flag.text}</Stamp> : d.flag?.tone === "soon" ? <Stamp tone="soon">{d.flag.text}</Stamp> : d.stage === "paid_out" ? <Stamp tone="paid">paid</Stamp> : d.stage === "negotiating" ? <Stamp tone="blue">{d.accepted_at ? "said yes" : "offer out"}</Stamp> : d.uncounted ? <Stamp tone="soon">unsigned</Stamp> : <span>{d.flag?.text || ""}</span>}
        {showOwner && d.ownerName ? <span>{d.ownerName}</span> : null}
      </span>
    </button>
  );
}

/** Something the inbox reader found and won't decide alone: one tap to add or match it, one to wave it off. */
function Draft({ e, creators, deals, onDone }: { e: PendingView; creators: CreatorLite[]; deals: DealView[]; onDone: (id: string) => void }) {
  const isMoney = e.kind === "payment_in" || e.kind === "payout";
  const [creatorId, setCreatorId] = useState(e.creatorId || ""); const [brand, setBrand] = useState(e.brand || ""); const [dealId, setDealId] = useState(e.candidates.length === 1 && (isMoney || e.kind === "signed") ? e.candidates[0].id : "");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  // every deal it could be, likeliest first. Deals the trackers already show as paid are offered too: the money
  // often lands after the payment tracker was updated, and then this is just the proof.
  const groups = useMemo(() => {
    const label = (d: DealView) => `${d.brandShort} x ${d.creatorFirst}${d.project_month ? `, ${monthName(d.project_month)}` : ""}${d.rate ? `, ${money(d.rate, d.currency)}` : ""} (${STAGE_LABEL[d.stage].toLowerCase()})`;
    const amount = Number(e.payload?.amount) || 0; const near = (x: number | null) => x != null && amount > 0 && (Math.abs(x - amount) <= Math.max(5, amount * 0.015) || Math.abs(x * 1.13 - amount) <= 5 || Math.abs(x * 1.05 - amount) <= 5);
    const taken = new Set<string>(); const out: { label: string; items: { id: string; label: string }[] }[] = [];
    const add = (name: string, list: DealView[], cap = 200) => { const items = list.filter((d) => !taken.has(d.id)).slice(0, cap); items.forEach((d) => taken.add(d.id)); if (items.length) out.push({ label: name, items: items.map((d) => ({ id: d.id, label: label(d) })) }); };
    const real = deals.filter((d) => d.stage !== "lost").sort((a, b) => a.brandShort.localeCompare(b.brandShort) || String(b.project_month || "").localeCompare(String(a.project_month || "")));
    const guesses = new Set(e.candidates.map((c) => c.id));
    if (!isMoney) {
      const theirs = real.filter((d) => creatorId && d.creatorId === creatorId && d.stage !== "paid_out");
      add("Best guesses", theirs.filter((d) => guesses.has(d.id)));
      add(out.length ? "Their other deals" : "Their deals", theirs);
      return out;
    }
    const pool = e.kind === "payout" ? real.filter((d) => d.stage !== "negotiating" && (!e.creatorId || d.creatorId === e.creatorId)) : real.filter((d) => d.stage !== "negotiating");
    add("Best guesses", pool.filter((d) => guesses.has(d.id)));
    add("Same amount", pool.filter((d) => near(e.kind === "payout" ? d.fee : d.rate)));
    add(e.kind === "payout" ? "Not paid out yet" : "Waiting on payment", pool.filter((d) => (e.kind === "payout" ? d.stage !== "paid_out" : ["invoiced", "live", "production", "booked"].includes(d.stage))));
    add("Already marked paid", pool.filter((d) => d.stage === "paid" || d.stage === "paid_out"), 300);
    return out;
  }, [e, deals, isMoney, creatorId]);
  async function send(action: "approve" | "dismiss") {
    setBusy(true); setErr("");
    const r = await fetch("/api/crm/review", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: e.id, action, creatorId: creatorId || undefined, brand: brand || undefined, dealId: dealId || undefined }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(j.error || "That didn't go through. Try again."); return; }
    onDone(e.id);
  }
  const stamp = isMoney ? (e.kind === "payout" ? "payout" : "payment in") : e.kind === "offer" ? "new offer" : e.kind === "signed" ? "contract signed" : "said yes";
  const pick = (
    <select value={dealId} onChange={(ev) => setDealId(ev.target.value)} aria-label={isMoney ? "Which deal is this money for" : "Which deal is this"}>
      <option value="">{isMoney ? "Which deal is this for?" : "A new deal"}</option>
      {groups.map((g) => <optgroup key={g.label} label={g.label}>{g.items.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</optgroup>)}
    </select>
  );
  return (
    <div className="slip slip-draft">
      <Stamp tone="blue">{stamp}</Stamp>
      <p>{e.summary}</p>
      <div className="row">
        {isMoney ? pick : (
          <>
            <select value={creatorId} onChange={(ev) => { setCreatorId(ev.target.value); setDealId(""); }} aria-label="Creator"><option value="">Which creator?</option>{creators.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            {groups.length > 0 && pick}
            {!dealId && <input value={brand} onChange={(ev) => setBrand(ev.target.value)} placeholder="Brand" aria-label="Brand" />}
          </>
        )}
      </div>
      {err && <p style={{ color: "var(--red)", fontSize: 12 }}>{err}</p>}
      <div className="row">
        <button type="button" className="no" disabled={busy} onClick={() => send("dismiss")}>{isMoney ? "Skip it" : "Not a deal"}</button>
        <button type="button" className="yes" disabled={busy || (isMoney ? !dealId : !dealId && (!creatorId || !brand.trim()))} onClick={() => send("approve")}>{isMoney || dealId ? "Match it" : "Add it"}</button>
      </div>
      {e.url && <a className="src" href={e.url} target="_blank" rel="noreferrer">Open the email</a>}
    </div>
  );
}
