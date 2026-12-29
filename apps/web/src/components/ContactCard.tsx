"use client";
import { useState } from "react";
import Link from "next/link";
import type { RosterCreator } from "./BrandWall";

export type ContactInfo = {
  contacts: { id: string; name: string | null; email: string | null; title: string | null; source: string; verified: boolean; source_url?: string | null; confidence?: number | null }[];
  research?: { status: string; summary: string | null; parent_company: string | null; agency: string | null; agency_url: string | null } | null;
  research_credits?: number | null;
  locked?: boolean;
  history: { status: string; created_at: string; creator_handle: string | null; by: string | null }[];
  excluded: boolean;
  domain?: string | null;
};

// The scanned creator is the EVIDENCE (this brand books creators like them).
// The pitch is written for one of the user's own roster creators.
export type LaunchHint = { product: string | null; kind: string; posted: string; window: string | null; hook: string | null };
export function ContactCard({ brandId, brand, creator, roster, info, expanded, onLoad, preferRoster, launch }: {
  brandId: string; brand: string; creator: { id: string; handle: string; platform: string; displayName: string };
  roster: RosterCreator[]; info?: ContactInfo | "loading"; expanded: boolean; onLoad: () => void; preferRoster?: string | null; launch?: LaunchHint | null;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [rosterId, setRosterId] = useState<string>((preferRoster && roster.find((r) => r.id === preferRoster)?.id) || roster[0]?.id || "");
  const [drafting, setDrafting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; msg: string; link?: string } | null>(null);
  const [stop, setStop] = useState<{ lines: { level: string; text: string; url?: string | null }[]; hard: boolean } | null>(null);
  const [manual, setManual] = useState("");

  if (!info) return <button className="num text-[11px] text-dim hover:text-accent" onClick={onLoad}>hover for contact</button>;
  if (info === "loading") return <div className="num flex items-center gap-2 text-[11px] text-dim"><span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" /> finding contact…</div>;

  const contact = info.contacts.find((c) => c.id === picked) || info.contacts[0];
  const lastPitch = info.history[0];
  const pitched = roster.find((r) => r.id === rosterId);

  async function draft(anyway = false) {
    setDrafting(true); setResult(null); setStop(null);
    const r = await fetch("/api/draft", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ brandId, creatorId: creator.id || null, rosterCreatorId: rosterId, contactId: contact?.id, launch: launch || null, anyway, toEmail: (contact?.email && !contact.email.startsWith("no-email:") ? contact.email : "") || manual }),
    });
    const j = await r.json();
    setDrafting(false);
    if (r.ok && j.mode === "compose") {
      const w = window.open(j.link, "_blank", "noopener");
      setResult({ ok: true, msg: w ? "Opened in Gmail. Review, then send or close (Gmail keeps the draft)." : "Pop-up blocked.", link: w ? undefined : j.link });
      return;
    }
    if (r.status === 409 && j.check) { setStop({ lines: j.check, hard: !!j.hard }); return; }
    if (r.status === 402) { setResult({ ok: false, msg: "You're out of pitch drafts on the free plan.", link: "/pricing" }); return; }
    setResult(r.ok ? { ok: true, msg: "Draft is in your Gmail Drafts folder.", link: j.link } : { ok: false, msg: j.error || "Draft failed" });
  }

  return (
    <div className="text-sm">
      {info.excluded && <div className="mb-2 rounded-md border border-bad/20 bg-badSoft px-3 py-1.5 font-mono text-[11px] text-bad">Excluded: do not pitch</div>}
      {lastPitch && (
        <div className={`mb-2 rounded-md border px-3 py-1.5 font-mono text-[11px] ${lastPitch.status === "replied" ? "border-ok/20 bg-okSoft text-ok" : "border-warn/20 bg-warnSoft text-warn"}`}>
          Pitched {new Date(lastPitch.created_at).toLocaleDateString()}{lastPitch.by ? ` by ${lastPitch.by}` : ""}{lastPitch.creator_handle ? ` for @${lastPitch.creator_handle}` : ""} · {lastPitch.status}{lastPitch.status === "replied" ? " · has replied before" : ""}
        </div>
      )}
      {contact ? (
        <div className="flex flex-wrap items-baseline gap-x-2">
          {expanded && contact.email?.startsWith("no-email:") && <input className="input-flat order-last !w-48 !py-1" placeholder="paste their email" value={manual} onChange={(e) => setManual(e.target.value)} />}
          <span className="font-medium">{contact.name || "Partnerships"}</span>
          {contact.title && <span className="text-muted">{contact.title}</span>}
          {info.locked ? (
            <span className="num text-[12px] text-muted">{contact.email} <a href="/pricing" className="ml-1 rounded bg-fg px-2 py-0.5 font-sans text-[11px] font-semibold text-white no-underline hover:bg-black">Reveal with Pro</a></span>
          ) : contact.email && !contact.email.startsWith("no-email:") ? (
            <a href={`mailto:${contact.email}`} className="num text-[12px] text-muted underline decoration-line underline-offset-2 hover:text-accent">{contact.email}</a>
          ) : (
            <span className="num text-[12px] text-dim">no verified email; reach them via the source</span>
          )}
          {contact.verified && <span className="font-mono text-[10px] text-ok" title="Verified deliverable">✓</span>}
          {contact.source === "apollo" && contact.source_url && <a href={contact.source_url} target="_blank" rel="noreferrer" className="font-mono text-[10px] text-dim hover:text-accent">linkedin ↗</a>}
          {contact.source === "agent" && (
            <span className="font-mono text-[10px] text-dim" title={`Found by research${contact.confidence != null ? `, confidence ${Math.round(contact.confidence * 100)}%` : ""}`}>
              {contact.verified ? "researched" : "suggested, unverified"}{contact.source_url && <> · <a href={contact.source_url} target="_blank" rel="noreferrer" className="hover:text-accent">source ↗</a></>}
            </span>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {info.research && (info.research.status === "queued" || info.research.status === "running") ? (
            <span className="text-muted"><span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent align-middle" />Researching who runs creator partnerships here. Usually about a minute.</span>
          ) : (
            <span className="text-muted">No contact on file{info.domain ? ` for ${info.domain}` : ""}.</span>
          )}
          {expanded && info.research !== undefined && (!info.research || info.research.status === "failed") && (
            <button className="btn-dark !px-4 !py-2 !text-[14px] !font-semibold" disabled={info.research_credits === 0}
              title={info.research_credits == null ? "Have the research agent find who runs creator partnerships: parent company, agency, and a verified or suggested email." : `${info.research_credits} research credit${info.research_credits === 1 ? "" : "s"} left in the beta`}
              onClick={async () => { const r = await fetch(`/api/contacts/${brandId}/research`, { method: "POST" }); const j = await r.json().catch(() => ({})); if (r.ok) onLoad?.(); else alert(j.error || "Research unavailable"); }}>
              {info.research?.status === "failed" ? "Research again" : "Research this brand"}{info.research_credits != null && <span className="ml-2 font-mono text-[11px] font-normal opacity-70">{info.research_credits} left</span>}
            </button>
          )}
          {expanded && <input className="input-flat !w-48 !py-1" placeholder="paste an email" value={manual} onChange={(e) => setManual(e.target.value)} />}
        </div>
      )}
      {info.research?.status === "done" && (info.research.summary || info.research.agency) && (
        <div className="mt-2 rounded-md border border-line bg-surface2/60 px-3 py-2 text-[12px] leading-relaxed text-muted">
          {info.research.summary}
          {info.research.agency && <> Creator work appears to run through <b className="text-fg">{info.research.agency}</b>{info.research.agency_url && <> (<a href={info.research.agency_url} target="_blank" rel="noreferrer" className="hover:text-accent">site ↗</a>)</>}.</>}
          {info.research.parent_company && <span className="num ml-1 text-[10px] text-dim">· parent: {info.research.parent_company}</span>}
        </div>
      )}
      {info.research?.status === "failed" && <div className="mt-2 text-[11px] text-dim">Research didn&apos;t turn up anyone we could verify.</div>}
      {expanded && info.contacts.length > 1 && (
        <select className="input-flat mt-2 !py-1" value={contact?.id} onChange={(e) => setPicked(e.target.value)}>
          {info.contacts.map((c) => <option key={c.id} value={c.id}>{c.name || c.email} {c.title ? `(${c.title})` : ""}</option>)}
        </select>
      )}

      {roster.length === 0 ? (
        <div className="mt-3 text-[12px] text-muted">
          To pitch, add a creator you represent in <Link href="/creators" className="text-accent hover:underline">Settings</Link>.
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {roster.length > 1 ? (
            <select className="input-flat !w-auto !py-1.5 font-mono text-[11px]" value={rosterId} onChange={(e) => setRosterId(e.target.value)} title="Which of your creators to pitch">
              {roster.map((r) => <option key={r.id} value={r.id}>{r.name}{r.handle ? ` (${r.handle.replace(/^@/, "@")})` : ""}</option>)}
            </select>
          ) : null}
          <button className="btn-primary !px-3.5 !py-1.5 !text-[12px]" disabled={drafting || info.excluded || !rosterId || (!contact?.email && !manual)} onClick={() => draft()}>
            {drafting ? "Writing…" : `Pitch ${pitched?.name || "creator"} to ${brand}`}
          </button>
          {result && (
            <span className={`font-mono text-[11px] ${result.ok ? "text-ok" : "text-bad"}`}>
              {result.msg} {result.link && <a className="underline" href={result.link} target="_blank" rel="noreferrer">open</a>}
            </span>
          )}
          {stop && (
            <div className="w-full rounded-md border border-warn/30 bg-warnSoft px-3 py-2 text-[12px] text-fg" role="alert">
              <ul className="space-y-1">{stop.lines.map((l, i) => <li key={i}>{l.url ? <a className="underline" href={l.url} target="_blank" rel="noreferrer">{l.text}</a> : l.text}</li>)}</ul>
              {!stop.hard && <button className="mt-2 underline" disabled={drafting} onClick={() => draft(true)}>I&apos;ve read this, draft it anyway</button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
