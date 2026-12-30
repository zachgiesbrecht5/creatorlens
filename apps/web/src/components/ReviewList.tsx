"use client";
import { useState } from "react";

export type ReviewDeal = { id: string; brand: string; creator: string; platform: string; evidence: string | null; url: string | null; published_at: string | null; signal: string | null; marked: boolean };      // marked: YouTube says somebody paid, and the text shows a code or a gift from this brand
export type ReviewBrand = { id: string; name: string; reason: string; deals: number };
export type ShadowRow = { id: number; creator: string; url: string | null; title: string | null; v1: string[]; v2: string[] };

async function send(body: Record<string, unknown>): Promise<{ error?: string; note?: string }> {
  const r = await fetch("/api/review", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const j = await r?.json().catch(() => null);
  return r?.ok ? { note: j?.note } : { error: j?.error || "That did not save. Try again." };
}
function useSettled() {
  const [done, setDone] = useState<Record<string, string>>({}), [error, setError] = useState<string | null>(null);
  const act = async (id: string | number, label: string, body: Record<string, unknown>) => { setError(null); setDone((d) => ({ ...d, [id]: label })); const { error: e, note } = await send({ id, ...body }); if (note) setDone((d) => ({ ...d, [id]: `${label}. ${note}` })); if (e) { setError(e); setDone((d) => { const n = { ...d }; delete n[id]; return n; }); } };
  return { done, error, act };
}
const Btn = ({ onClick, children, tone = "text-accent" }: { onClick: () => void; children: React.ReactNode; tone?: string }) => <button type="button" onClick={onClick} className={`${tone} hover:underline`}>{children}</button>;

export function ReviewDeals({ rows }: { rows: ReviewDeal[] }) {
  const { done, error, act } = useSettled(); const [names, setNames] = useState<Record<string, string>>({});
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted">Nothing waiting. Posts land here when they are clearly commercial and the brand is not.</p>;
  return (
    <div className="divide-y divide-line">
      {error && <p className="py-2 text-[12px] text-bad">{error}</p>}
      {rows.map((r) => {
        const unnamed = r.brand.startsWith("("), marked = r.marked;
        return (
          <div key={r.id} className="py-3 text-[13px]">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-medium">{unnamed ? "Brand not named" : r.brand.replace(/\s*\(\?\)$/, "")}</span>
              <span className="text-muted">@{r.creator}</span>
              {r.url && <a href={r.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">open post ↗</a>}
              <span className="num text-[11px] text-dim">{r.signal}</span>
            </div>
            {r.evidence && <p className="mt-1 text-[12.5px] text-muted">{r.evidence}</p>}
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px]">
              {done[r.id] ? <span className="text-dim">{done[r.id]}</span> : <>
                {!unnamed && <Btn onClick={() => act(r.id, "confirmed", { kind: "deal", action: "confirm" })}>{marked ? "they paid" : "right brand"}</Btn>}
                {marked && <Btn onClick={() => act(r.id, "only a code or a gift", { kind: "deal", action: "plain" })}>only a code or a gift</Btn>}
                <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); const b = (names[r.id] || "").trim(); if (b) act(r.id, `named ${b}`, { kind: "deal", action: "name", brand: b }); }}>
                  <input value={names[r.id] || ""} onChange={(e) => setNames((n) => ({ ...n, [r.id]: e.target.value }))} placeholder={unnamed ? "which brand is it?" : marked ? "or type who paid" : "or type the right one"} aria-label="Brand name" className="input !w-48 !py-1 text-[12px]" />
                  {(names[r.id] || "").trim() && <button className="text-accent hover:underline">save</button>}
                </form>
                <Btn tone="text-muted" onClick={() => act(r.id, "not a deal", { kind: "deal", action: "reject" })}>not a deal</Btn>
              </>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ReviewBrands({ rows }: { rows: ReviewBrand[] }) {
  const { done, error, act } = useSettled();
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted">Nothing waiting. Names land here when the model doubts them but creators have disclosed deals.</p>;
  return (
    <div className="divide-y divide-line">
      {error && <p className="py-2 text-[12px] text-bad">{error}</p>}
      {rows.map((b) => (
        <div key={b.id} className="flex flex-wrap items-baseline justify-between gap-3 py-3 text-[13px]">
          <div className="min-w-0"><span className="font-medium">{b.name}</span> <span className="num text-[11px] text-dim">{b.deals} posts</span><p className="text-[12px] text-muted">{b.reason}</p></div>
          <div className="flex gap-3 text-[12px]">{done[b.id] ? <span className="text-dim">{done[b.id]}</span> : <><Btn onClick={() => act(b.id, "kept", { kind: "brand", action: "keep" })}>real company</Btn><Btn tone="text-muted" onClick={() => act(b.id, "hidden", { kind: "brand", action: "hide" })}>hide everywhere</Btn></>}</div>
        </div>
      ))}
    </div>
  );
}

export function ShadowReview({ rows }: { rows: ShadowRow[] }) {
  const { done, error, act } = useSettled();
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto">
      {error && <p className="py-2 text-[12px] text-bad">{error}</p>}
      <table className="tbl"><thead><tr><th>Post</th><th>Now</th><th>New detector</th><th>Which is right?</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td className="max-w-[220px]"><a href={r.url || "#"} target="_blank" rel="noreferrer" className="block truncate text-accent hover:underline">{r.title || "open post"}</a><span className="text-[11px] text-muted">@{r.creator}</span></td>
            <td className="text-[12px]">{r.v1.join("; ") || <span className="text-dim">nothing</span>}</td><td className="text-[12px]">{r.v2.join("; ") || <span className="text-dim">nothing</span>}</td>
            <td className="whitespace-nowrap text-[12px]">{done[r.id] ? <span className="text-dim">{done[r.id]}</span> : <span className="flex gap-3">{([["v1", "now"], ["v2", "new"], ["both", "both"], ["neither", "neither"]] as const).map(([v, l]) => <Btn key={v} onClick={() => act(r.id, l, { kind: "shadow", verdict: v })}>{l}</Btn>)}</span>}</td>
          </tr>))}</tbody></table>
    </div>
  );
}
