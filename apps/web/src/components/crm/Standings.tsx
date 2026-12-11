import Link from "next/link";
import { Face } from "@/components/crm/bits";

// The leaderboard's parts. They take ready-made text and numbers, so the page decides what counts and these
// only decide how it reads: rank, name, a bar, a total. Who is in front should be obvious at a glance.

export type RankLine = { id: string; what: string; amount: string; href: string | null };
export type RankRow = {
  id: string; name: string; avatar: string | null;
  /** 1 for whoever is in front (more than one on a tie); null for someone with nothing booked */
  rank: number | null;
  /** how far the bar runs, as a share of the longest one (0 to 1) */
  reach: number; total: string; lines: RankLine[];
};

export function Standings({ rows }: { rows: RankRow[] }) {
  return (
    <ol className="ranks">
      {rows.map((r) => (
        <li className="rank" key={r.id || "none"} data-lead={r.rank === 1 ? "" : undefined} data-on={r.rank ? "" : undefined}>
          <span className="rank-n" aria-label={r.rank ? `Place ${r.rank}` : "Nothing booked"}>{r.rank ?? ""}</span>
          <div className="rank-who"><Face src={r.avatar} name={r.name} /><span>{r.name}</span></div>
          <div className="rank-feed">
            {r.rank != null && <div className="rank-bar" style={{ width: `${Math.max(1, r.reach * 100)}%` }} aria-hidden />}
            {r.lines.length > 0 && (
              <ul className="rank-deals">
                {r.lines.map((l) => <li key={l.id}>{l.href ? <Link href={l.href}>{l.what}</Link> : l.what}{r.lines.length > 1 && l.amount ? <span className="num">{l.amount}</span> : null}</li>)}
              </ul>
            )}
          </div>
          <div className="rank-total">{r.total}</div>
        </li>
      ))}
    </ol>
  );
}

export type WaitLine = { id: string; what: string; amount: string; href: string | null };
/** Deals that look booked but aren't in the Brand Deal Tracker and have no signing date, so nothing counts them yet. Shut until someone wants the list. */
export function Waiting({ lines, more, total }: { lines: WaitLine[]; more: number; total: string }) {
  if (!lines.length) return null;
  return (
    <details className="fold">
      <summary>{lines.length + more} not counted yet: not in the Brand Deal Tracker or signed{total ? <span>{total}</span> : null}</summary>
      <ul className="plain">
        {lines.map((l) => <li key={l.id}>{l.href ? <Link href={l.href}>{l.what}</Link> : <span>{l.what}</span>}<span className="num">{l.amount}</span></li>)}
        {more > 0 && <li><span>and {more} more</span></li>}
      </ul>
    </details>
  );
}

/** Every deal booked in the month, biggest first. Shut until someone wants the list. */
export function Booked({ lines, title }: { lines: WaitLine[]; title: string }) {
  if (!lines.length) return null;
  return (
    <details className="fold">
      <summary>{title}</summary>
      <ul className="plain">
        {lines.map((l) => <li key={l.id}>{l.href ? <Link href={l.href}>{l.what}</Link> : <span>{l.what}</span>}<span className="num">{l.amount}</span></li>)}
      </ul>
    </details>
  );
}

export type MonthRow = { key: string; label: string; n: number; usd: string; cad: string; reach: number; now: boolean };
/** Six months of bookings, each in US and Canadian dollars. */
export function Months({ rows }: { rows: MonthRow[] }) {
  return (
    <table className="mtable">
      <thead><tr><th scope="col"><span className="sr-only">Month</span></th><th scope="col"><span className="sr-only">Share of the best month</span></th><th scope="col">Deals</th><th scope="col">USD</th><th scope="col">CAD</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} data-now={r.now ? "" : undefined}>
            <th scope="row">{r.label}</th>
            <td className="mtable-bar"><div><i style={{ width: `${r.n ? Math.max(1.5, r.reach * 100) : 0}%` }} /></div></td>
            <td className="num">{r.n || ""}</td><td className="num">{r.n ? r.usd : ""}</td><td className="num cad">{r.n ? r.cad : ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
