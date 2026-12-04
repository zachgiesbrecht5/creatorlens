"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Owners set how many deals the month is aiming for. */
export function GoalEdit({ month, goal, label }: { month: string; goal: number | null; label: string }) {
  const router = useRouter();
  const [v, setV] = useState(goal ? String(goal) : ""); const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    await fetch("/api/crm/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: { month, deals: Number(v || 0) } }) }).catch(() => {});
    setBusy(false); router.refresh();
  }
  return (
    <span className="goal-edit">
      {label}'s goal
      <input className="crm-in" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9]/g, ""))} placeholder="deals" aria-label={`${label} goal, in deals`} />
      <button type="button" className="crm-btn" disabled={busy || v === (goal ? String(goal) : "")} onClick={save}>Save goal</button>
    </span>
  );
}

/** Owners choose who looks after a creator; their nudges and open deals follow. */
export function ManagerPick({ creatorId, managerId, people }: { creatorId: string; managerId: string | null; people: { id: string; name: string }[] }) {
  const router = useRouter();
  const [v, setV] = useState(managerId || ""); const [busy, setBusy] = useState(false);
  async function change(userId: string) {
    setV(userId); setBusy(true);
    await fetch("/api/crm/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ managerOf: { creatorId, userId } }) }).catch(() => {});
    setBusy(false); router.refresh();
  }
  return <select className="crm-sel" value={v} disabled={busy} onChange={(e) => change(e.target.value)} aria-label="Managed by">{!v && <option value="">nobody yet</option>}{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>;
}
