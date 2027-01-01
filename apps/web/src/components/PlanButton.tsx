"use client";
import { useState } from "react";

export function PlanButton({ plan, signedIn, current }: { plan: "pro" | "agency"; signedIn: boolean; current: boolean }) {
  const [interval, setInterval] = useState<"monthly" | "yearly">("monthly");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [code, setCode] = useState("");
  if (current) return <a href="/settings" className="btn-ghost w-full justify-center">Manage in Settings</a>;
  if (!signedIn) return <a href={`/login?next=/pricing`} className="btn-dark w-full justify-center">Sign in to start</a>;
  async function go() {
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/billing/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan, interval, code: code.trim() || undefined }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) { setErr(j.error || "Checkout couldn't start. Try again in a minute."); setBusy(false); return; }
      window.location.href = j.url;
    } catch {
      setErr("Checkout couldn't start. Check your connection and try again."); setBusy(false);
    }
  }
  return (
    <div>
      <div className="mb-2.5 flex justify-center"><div className="seg">
        {(["monthly", "yearly"] as const).map((i) => <button key={i} onClick={() => setInterval(i)} className={interval === i ? "on" : ""}>{i === "yearly" ? "Yearly, 2 months free" : "Monthly"}</button>)}
      </div></div>
      <button onClick={go} disabled={busy} className="btn-dark w-full justify-center">{busy ? "Opening checkout…" : `Start ${plan === "pro" ? "Pro" : "Agency"}`}</button>
      <div className="mt-2 text-center">
        {showCode ? (
          <input value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") go(); }} placeholder="Promo code" autoFocus
            className="w-full rounded-full border border-line2 bg-white/70 px-3 py-1.5 text-center text-[12.5px] outline-none focus:border-blush" />
        ) : (
          <button onClick={() => setShowCode(true)} className="font-mono text-[11px] text-muted hover:text-fg">Have a code?</button>
        )}
      </div>
      {err && <p className="mt-2 text-center text-[11px] text-bad">{err}</p>}
    </div>
  );
}
