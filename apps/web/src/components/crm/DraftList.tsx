"use client";
import { useState } from "react";
import { dayTime, type DraftView } from "@/lib/crm-format";

/** Emails that will send themselves, and saved drafts with something wrong. Nothing here is sent or changed: it opens Gmail. */
export function DraftList({ planned, fix, read, tz }: { planned: DraftView[]; fix: DraftView[]; read: number; tz: string }) {
  const [gone, setGone] = useState<Set<string>>(new Set()); const [all, setAll] = useState(false);
  const list = fix.filter((d) => !gone.has(d.key)); const shown = all ? list.slice(0, 200) : list.slice(0, 5);
  async function fine(d: DraftView) { setGone((g) => new Set(g).add(d.key)); await fetch("/api/crm/play", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ draft: d.key }) }).catch(() => {}); }
  if (!planned.length && !list.length) return <p className="empty">{read ? `All ${read} saved drafts look fine.` : "Drafts haven't been read yet."}</p>;
  return (
    <>
      <ul className="list">
        {planned.map((d) => <li key={d.key}><i className="dot" data-sev={d.flags.length ? 3 : 2} aria-hidden /><a className="n-title" href={d.url} target="_blank" rel="noreferrer" title={`To ${d.to}`}>{d.subject}</a><span className="tag" data-tone="soon">{d.flags[0]?.text ? `${d.flags[0].text}. ` : ""}Sends itself {dayTime(d.sendAt!, tz)}</span></li>)}
        {shown.map((d) => <li key={d.key}><i className="dot" data-sev={["old", "twin", "answered"].includes(d.flags[0].code) ? 1 : 2} aria-hidden /><a className="n-title" href={d.url} target="_blank" rel="noreferrer" title={`To ${d.to}`}>{d.subject}</a><span className="tag">{d.flags.map((f) => f.text).join(", ")}</span><span className="n-acts"><button type="button" className="text-btn" onClick={() => fine(d)} title="Hide this note until the draft is edited">It's fine</button></span></li>)}
      </ul>
      {list.length > 5 && <button type="button" className="more" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `${list.length - 5} more`}</button>}
    </>
  );
}
