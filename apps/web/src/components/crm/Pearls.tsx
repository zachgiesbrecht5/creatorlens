// A pearl is a booked deal. Its colour is whoever booked it and its size is what it's worth, so a strand, a ring or a
// stack can be read without a word on it. These only draw: the page decides what counts, and says it in text as well.
import type { CSSProperties, ReactNode } from "react";

/** The same eight colours as flat ink, for marks too thin to shade like a sphere. */
const INK = ["#f2789f", "#7f9dee", "#ffae8c", "#a88cec", "#c63a80", "#7accd1", "#f3c262", "#d9d0ee"];
const px = (n: number) => `${+n.toFixed(1)}px`; const pct = (n: number) => `${+n.toFixed(2)}%`;
const vars = (v: Record<string, string | number>) => v as CSSProperties;

export function Bead({ c, size = 14, title, delay }: { c: number | null; size?: number; title?: string; delay?: number }) {
  return <i className={c == null ? "bead bead-none" : "bead"} title={title} aria-hidden style={vars({ "--i": c ?? 0, "--s": px(size), ...(delay != null ? { "--d": `${Math.round(delay)}ms` } : {}) })} />;
}

/** Who each colour is. `n` prints the count beside the name. */
export function Key({ people }: { people: { name: string; c: number; n?: number }[] }) {
  return <ul className="key">{people.map((p) => <li key={p.name}><Bead c={p.c} size={10} />{p.name}{p.n != null && <b>{p.n}</b>}</li>)}</ul>;
}

/** A circle of pearls: the month's goal all the way round, filled in as deals are booked. */
export function Ring({ lit, of, label, children }: { lit: { c: number; title: string }[]; of: number; label: string; children: ReactNode }) {
  const n = Math.max(of, lit.length, 12), R = 43; const size = Math.min(8.6, ((2 * Math.PI * R) / n) * 0.8);
  return (
    <div className="pearl-ring" role="img" aria-label={label}>
      {Array.from({ length: n }, (_, k) => { const a = (k / n) * 2 * Math.PI - Math.PI / 2, d = lit[k]; return (
        <i key={k} className={d ? "bead pop" : "bead bead-none"} title={d?.title} style={vars({ "--i": d?.c ?? 0, left: pct(50 + R * Math.cos(a)), top: pct(50 + R * Math.sin(a)), width: pct(size), height: pct(size), "--d": `${k * 22}ms` })} />
      ); })}
      <div className="ring-mid">{children}</div>
    </div>
  );
}

/** One person's deals on a thread. The longest thread has booked the most. */
export function Strand({ deals, reach, c }: { deals: { id: string; usd: number; title: string }[]; reach: number; c: number }) {
  const big = Math.max(1, ...deals.map((d) => d.usd)); const sag = 5 + reach * 10;
  return (
    <div className="strand" aria-hidden style={vars({ width: pct(Math.max(6, reach * 100)) })}>
      <svg viewBox="0 0 100 20" preserveAspectRatio="none"><path d={`M0 1 Q50 ${1 + sag * 2} 100 1`} vectorEffect="non-scaling-stroke" /></svg>
      {deals.map((d, k) => { const t = deals.length > 1 ? k / (deals.length - 1) : 1, s = 13 + 15 * Math.sqrt(d.usd / big) * Math.min(1, 0.55 + reach / 2); return (
        <i key={d.id} className="bead pop" title={d.title} style={vars({ "--i": c, "--s": px(s), left: pct(t * 100), top: px(20 + sag * 4 * t * (1 - t)), "--d": `${120 + k * 70}ms` })} />
      ); })}
    </div>
  );
}

export type Stack = { key: string; label: string; n: number; top: string; under: string; now: boolean; deals: number[] };
/** Months side by side, a slip for every deal. */
export function Stacks({ months, label }: { months: Stack[]; label: string }) {
  const most = Math.max(12, ...months.map((m) => m.n));
  return (
    <ol className="stacks" aria-label={label} style={vars({ "--most": most })}>
      {months.map((m, x) => (
        <li key={m.key} data-now={m.now ? "" : undefined}>
          <span className="stack" aria-hidden>{m.deals.map((c, k) => <i key={k} style={vars({ "--c": INK[c], "--d": `${x * 60 + k * 14}ms` })} />)}</span>
          <b className="num">{m.n ? m.top : "None yet"}</b><span>{m.label}{m.n ? `, ${m.n}` : ""}</span>{m.under && <small className="num">{m.under}</small>}
        </li>
      ))}
    </ol>
  );
}

/** A share of something as an arc, rose into blue. */
export function Arc({ share, children, label }: { share: number; children: ReactNode; label: string }) {
  return <div className="arc" role="img" aria-label={label} style={vars({ "--p": Math.min(1, Math.max(0, share)).toFixed(4) })}><div>{children}</div></div>;
}
