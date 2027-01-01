"use client";
import { useEffect, useRef, useState } from "react";

export type GoalDeal = { id: string; usd: number; c: number; what: string };

/**
 * The year's target written in pearls. Every pearl is the same slice of the goal; they turn from white to the colour of
 * whoever booked the deal as the money comes in, left to right, oldest first. Point at one to see which deal it is.
 * The numbers beside it say the same thing in text, so this is decoration to a screen reader.
 */
export function GoalBeads({ text, target, deals }: { text: string; target: number; deals: GoalDeal[] }) {
  const box = useRef<HTMLDivElement>(null), ref = useRef<HTMLCanvasElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const spots = useRef<{ x: number; y: number; r: number; d: number }[]>([]);
  const key = `${text}|${target}|${deals.map((d) => `${d.id}:${d.usd}:${d.c}`).join()}`;
  useEffect(() => {
    const el = box.current, cv = ref.current; if (!el || !cv) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches; const sheet = new Image(); sheet.src = "/sky/beads.webp";
    let raf = 0, alive = true, played = false;
    type P = { x: number; y: number; d: number; c: number; in: number; on: number; from: number };
    const plan = (W: number): { ps: P[]; H: number; r: number } => {
      // write the text big, off screen, then keep every point of a honeycomb that lands on ink
      const H = Math.round(Math.min(230, W * 0.4)), off = document.createElement("canvas"), g = off.getContext("2d", { willReadFrequently: true })!; off.width = W; off.height = H;
      let size = H * 1.22; const font = (s: number) => `800 ${s}px Inter, system-ui, sans-serif`; g.font = font(size); const wide = g.measureText(text).width; if (wide > W * 0.97) size *= (W * 0.97) / wide;
      g.font = font(size); const t0 = g.measureText(text), high = t0.actualBoundingBoxAscent + t0.actualBoundingBoxDescent; if (high > H * 0.95) { size *= (H * 0.95) / high; g.font = font(size); }
      g.textBaseline = "alphabetic"; const m = g.measureText(text), tall = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent; g.fillText(text, 2, (H - tall) / 2 + m.actualBoundingBoxAscent);
      const ink = g.getImageData(0, 0, W, H).data, hit = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && ink[((y | 0) * W + (x | 0)) * 4 + 3] > 120;
      const step = Math.max(6.2, size / 21), r = step * 0.545; const ps: P[] = [];
      for (let row = 0, y = r; y < H; row++, y += step * 0.88) for (let x = r + (row % 2 ? step / 2 : 0); x < W; x += step) { let n = 0; for (const [dx, dy] of [[0, 0], [r * .62, 0], [-r * .62, 0], [0, r * .62], [0, -r * .62]]) if (hit(x + dx, y + dy)) n++; if (n >= 4) ps.push({ x, y, d: -1, c: 7, in: 0, on: 0, from: 0 }); }
      ps.sort((a, b) => a.x + a.y * 0.12 - (b.x + b.y * 0.12));
      // hand the pearls out to the deals in order; each covers as many as its share of the goal
      const each = target / Math.max(1, ps.length); let sum = 0, at = 0; const ends = deals.map((d) => (sum += d.usd));
      ps.forEach((p, k) => { const mid = (k + 0.5) * each; while (at < ends.length && ends[at] < mid) at++; if (at < ends.length) { p.d = at; p.c = deals[at].c; } p.in = k * 1.5 + Math.random() * 260; p.from = 30 + Math.random() * 90; });
      if (ps[0] && deals.length && ps[0].d < 0) { ps[0].d = 0; ps[0].c = deals[0].c; }      // the first booking always shows
      const lit = ps.filter((p) => p.d >= 0).length; ps.forEach((p, k) => { p.on = p.d >= 0 ? 900 + (k / Math.max(1, lit)) * Math.min(1500, 260 + lit * 9) : 0; });
      return { ps, H, r };
    };
    const draw = (now: boolean) => {
      const W = Math.round(el.clientWidth); if (W < 40) return; cancelAnimationFrame(raf);
      const { ps, H, r } = plan(W), dpr = Math.min(2, window.devicePixelRatio || 1); cv.width = W * dpr; cv.height = H * dpr; cv.style.height = `${H}px`; const g = cv.getContext("2d")!; g.scale(dpr, dpr); g.imageSmoothingQuality = "high";
      spots.current = ps.map((p) => ({ x: p.x, y: p.y, r, d: p.d })); const t0 = performance.now(), cell = sheet.naturalWidth / 8; const end = now ? 0 : Math.max(...ps.map((p) => Math.max(p.in + 620, p.on + 420)), 0);
      const frame = (ts: number) => {
        if (!alive) return; const t = now ? 1e9 : ts - t0; g.clearRect(0, 0, W, H);
        for (const p of ps) {
          const k = Math.min(1, Math.max(0, (t - p.in) / 620)); if (!k) continue; const e = 1 + 2.1 * Math.pow(k - 1, 3) + 1.1 * Math.pow(k - 1, 2); // settles with a small bounce
          const f = p.on ? Math.min(1, Math.max(0, (t - p.on) / 420)) : 0, turn = f > 0 && f < 1 ? Math.abs(Math.cos(f * Math.PI)) : 1, c = f > 0.5 ? p.c : 7, s = r * 2 * (f > 0 && f < 1 ? 1 + 0.22 * Math.sin(f * Math.PI) : 1);
          g.globalAlpha = Math.min(1, k * 1.6); const w = Math.max(1, s * turn), y = p.y - (1 - e) * p.from; g.drawImage(sheet, c * cell, 0, cell, cell, p.x - w / 2, y - s / 2, w, s);
        }
        g.globalAlpha = 1; if (t < end) raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };
    const go = async () => { await Promise.all([sheet.decode().catch(() => {}), document.fonts?.load("800 100px Inter").catch(() => {})]); if (!alive) return; draw(still || played); played = true; };
    go(); let w = el.clientWidth; const ro = new ResizeObserver(() => { if (Math.abs(el.clientWidth - w) > 3) { w = el.clientWidth; if (played) draw(true); } }); ro.observe(el);
    return () => { alive = false; cancelAnimationFrame(raf); ro.disconnect(); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const point = (e: React.PointerEvent) => {
    const b = ref.current!.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; const s = spots.current.find((p) => Math.hypot(p.x - x, p.y - y) < p.r * 1.15);
    setTip(s && s.d >= 0 ? { x: Math.min(b.width - 20, Math.max(20, s.x)), y: s.y - s.r, text: deals[s.d].what } : null);
  };
  return (
    <div className="goal-beads" ref={box} aria-hidden>
      <canvas ref={ref} onPointerMove={point} onPointerDown={point} onPointerLeave={() => setTip(null)} />
      {tip && <span className="bead-tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</span>}
    </div>
  );
}
