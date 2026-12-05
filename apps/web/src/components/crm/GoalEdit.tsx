"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Owners set how many deals the month is aiming for. The save button only shows once the number changes. */
export function GoalEdit({ month, goal, label }: { month: string; goal: number | null; label: string }) {
  const router = useRouter();
  const [v, setV] = useState(goal ? String(goal) : ""); const [busy, setBusy] = useState(false);
  const changed = v !== (goal ? String(goal) : "");
  async function save() {
    setBusy(true);
    await fetch("/api/crm/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: { month, deals: Number(v || 0) } }) }).catch(() => {});
    setBusy(false); router.refresh();
  }
  return (
    <form className="goal-edit" onSubmit={(e) => { e.preventDefault(); if (changed && !busy) save(); }}>
      <label htmlFor="crm-goal">Goal</label>
      <input id="crm-goal" className="crm-in" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/[^0-9]/g, ""))} aria-label={`${label} goal, in deals`} />
      {changed && <button type="submit" className="crm-btn" disabled={busy}>Save</button>}
    </form>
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
  return <select className="crm-sel" value={v} disabled={busy} onChange={(e) => change(e.target.value)} aria-label="Managed by">{!v && <option value="">No manager yet</option>}{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>;
}
