"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { CreatorLite } from "@/lib/crm-format";

// Names in the trackers' Creator column that matched nobody on the roster. Say who each one is once
// and every row under that name comes in on the next read.
export function Unmatched({ names, creators }: { names: string[]; creators: CreatorLite[] }) {
  const router = useRouter();
  const [left, setLeft] = useState(names); const [pick, setPick] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  if (!left.length) return null;
  async function send(name: string, creatorId: string | null) {
    setBusy(true);
    const r = await fetch("/api/crm/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ alias: { name, creatorId } }) });
    setBusy(false);
    if (r.ok) { setLeft((l) => l.filter((n) => n !== name)); router.refresh(); }
  }
  return (
    <div className="crm-note">
      {left.length === 1 ? "One name in the trackers doesn't match a creator, so its rows are waiting." : `${left.length} names in the trackers don't match a creator, so their rows are waiting.`}
      {left.map((n) => (
        <div key={n} style={{ marginTop: 6 }}>
          <b>{n}</b> is
          <select className="crm-sel" value={pick[n] || ""} onChange={(e) => setPick((p) => ({ ...p, [n]: e.target.value }))} aria-label={`Who is ${n}`}><option value="">pick a creator</option>{creators.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <button type="button" className="crm-btn" disabled={busy || !pick[n]} onClick={() => send(n, pick[n])}>Save</button>
          <button type="button" className="crm-btn crm-btn-quiet" disabled={busy} onClick={() => send(n, null)}>Not a creator</button>
        </div>
      ))}
    </div>
  );
}
