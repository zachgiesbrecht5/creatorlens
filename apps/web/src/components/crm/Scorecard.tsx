"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { SCORE_ITEMS } from "@/lib/crm-plan";

type Counts = Record<string, number>;
export type ScoreDay = { date: string; label: string; future: boolean; counts: Counts };

const done = (c: Counts) => SCORE_ITEMS.filter((i) => (c[i.key] || 0) >= i.goal).length;

/**
 * The day's seven lines. Tap the circle to mark a line done, or step the count. Saves itself a moment after the
 * last tap. The strip on top is the working week: tap a day to fill in one you missed.
 */
export function Scorecard({ days, today }: { days: ScoreDay[]; today: string }) {
  const router = useRouter();
  const [all, setAll] = useState<Record<string, Counts>>(() => Object.fromEntries(days.map((d) => [d.date, d.counts])));
  const [sel, setSel] = useState(days.find((d) => d.date === today)?.date || days[days.length - 1]?.date);
  const [state, setState] = useState<"" | "saving" | "error">("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const c = all[sel] || {};

  function set(key: string, v: number) {
    const next = { ...c, [key]: Math.max(0, v) };
    setAll((a) => ({ ...a, [sel]: next }));
    if (timer.current) clearTimeout(timer.current);
    const date = sel;
    timer.current = setTimeout(async () => {
      setState("saving");
      const r = await fetch("/api/crm/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ day: { date, counts: next } }) }).catch(() => null);
      setState(r?.ok ? "" : "error");
      if (r?.ok) router.refresh();
    }, 700);
  }

  return (
    <div className="score">
      <div className="score-week" role="tablist" aria-label="Day">
        {days.map((d) => { const n = done(all[d.date] || {}); return (
          <button key={d.date} type="button" role="tab" aria-selected={d.date === sel} disabled={d.future} onClick={() => setSel(d.date)} data-full={n === SCORE_ITEMS.length ? "" : undefined}>
            <span>{d.label}</span>
            <i aria-hidden style={{ ["--fill" as any]: `${(n / SCORE_ITEMS.length) * 100}%` }} />
            <span className="sr-only">{n} of {SCORE_ITEMS.length} done</span>
          </button>
        ); })}
      </div>
      <ul className="score-list">
        {SCORE_ITEMS.map((it) => { const v = c[it.key] || 0; const ok = v >= it.goal; return (
          <li key={it.key} data-done={ok ? "" : undefined}>
            <button type="button" className="tick" aria-pressed={ok} aria-label={`${it.label}: ${ok ? "done" : "mark done"}`} onClick={() => set(it.key, ok ? 0 : it.goal)}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M3.5 8.5l3 3 6-7" /></svg>
            </button>
            <span className="score-label" title={it.hint}>{it.label}</span>
            {it.goal > 1 && (
              <span className="step">
                <button type="button" className="icon-btn" aria-label={`One fewer: ${it.label}`} disabled={!v} onClick={() => set(it.key, v - 1)}>−</button>
                <span className="num">{v}<em>/{it.goal}</em></span>
                <button type="button" className="icon-btn" aria-label={`One more: ${it.label}`} onClick={() => set(it.key, v + 1)}>+</button>
              </span>
            )}
          </li>
        ); })}
      </ul>
      {state === "error" && <p className="score-err">Didn't save. Tap again to retry.</p>}
    </div>
  );
}
