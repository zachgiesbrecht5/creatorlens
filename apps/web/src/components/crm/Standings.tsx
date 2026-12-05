import Link from "next/link";
import { Face, Stamp } from "@/components/crm/bits";

// The leaderboard's parts. All of them take ready-made text and numbers, so the page decides what counts
// and these only decide how it reads: who is in front has to be obvious from across the room.

export type RankLine = { id: string; what: string; amount: string; when: string; href: string | null; weight: number };
export type RankRow = {
  id: string; name: string; avatar: string | null;
  /** 1 for whoever is in front; null for someone with nothing on the board yet */
  rank: number | null; tied: boolean;
  /** how far the tape runs, as a share of the longest one (0 to 1) */
  reach: number; main: string; sub: string[]; lines: RankLine[];
};

/** The week's standings: one slot per person, in rank order, each feeding a tape as long as what they booked. */
export function Standings({ rows, lcd, none }: { rows: RankRow[]; lcd: { label: string; value: string }[]; none: string }) {
  return (
    <div className="standings">
      <div className="machine">
        <div className="machine-face">
          <span className="machine-brand">Sponsorprint</span>
          <div className="lcd" role="status">{lcd.map((x) => <div key={x.label}><span>{x.label}</span><b>{x.value}</b></div>)}</div>
        </div>
        <ol className="ranks">
          {rows.map((r, i) => {
            const lead = r.rank === 1;
            return (
              <li className="rank" key={r.id || "none"} data-lead={lead ? "" : undefined} data-on={r.rank ? "" : undefined} style={{ ["--c" as string]: i }}>
                <span className="rank-n" aria-label={r.rank ? `Place ${r.rank}${r.tied ? ", tied" : ""}` : "Not on the board yet"}>{r.rank ?? ""}</span>
                <div className="rank-who">
                  <Face src={r.avatar} name={r.name} />
                  <div><b>{r.name}</b>{lead && <Stamp tone="paid">{r.tied ? "tied in front" : "in front"}</Stamp>}</div>
                </div>
                <div className="rank-feed">
                  <div className="rank-track">
                    {r.lines.length > 0
                      ? <div className="rank-tape" style={{ width: `${Math.max(2.5, r.reach * 100)}%` }} aria-hidden>{r.lines.map((l) => <i key={l.id} style={{ flexGrow: Math.max(l.weight, 0.0001) }} />)}</div>
                      : <span className="rank-none">{none}</span>}
                  </div>
                  {r.lines.length > 0 && (
                    <ul className="rank-deals">
                      {r.lines.map((l) => <li key={l.id}>{l.href ? <Link href={l.href}>{l.what}</Link> : <span>{l.what}</span>}<span className="num">{l.amount}</span><span className="when">{l.when}</span></li>)}
                    </ul>
                  )}
                </div>
                <div className="rank-total"><b>{r.main}</b>{r.sub.map((s) => <span key={s}>{s}</span>)}</div>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

export type WaitLine = { id: string; what: string; amount: string; why: string; href: string | null };
/** Deals that look booked but have no signing date, so nothing counts them yet. */
export function Waiting({ lines, more, total }: { lines: WaitLine[]; more: number; total: string }) {
  if (!lines.length) return null;
  const n = lines.length + more;
  return (
    <div className="wait">
      <h3>Not counted yet: {n} {n === 1 ? "deal" : "deals"} with no signed contract on file{total ? `, ${total}` : ""}</h3>
      <p>Each one counts from the day its contract is signed. If it&apos;s already signed, open the deal and fill in &ldquo;Contract signed&rdquo;.</p>
      <ul>
        {lines.map((l) => <li key={l.id}>{l.href ? <Link href={l.href}>{l.what}</Link> : <span>{l.what}</span>}<span className="num">{l.amount}</span><span className="why">{l.why}</span></li>)}
        {more > 0 && <li className="why">and {more} more</li>}
      </ul>
    </div>
  );
}

export type MonthRow = { key: string; label: string; n: number; usd: string; cad: string; reach: number; now: boolean };
/** Six months of bookings, each in US and Canadian dollars. */
export function Months({ rows }: { rows: MonthRow[] }) {
  return (
    <table className="mtable">
      <thead><tr><th scope="col">Month</th><th scope="col" aria-label="Share of the best month" /><th scope="col">Deals</th><th scope="col">USD</th><th scope="col">CAD</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} data-now={r.now ? "" : undefined}>
            <th scope="row">{r.label}</th>
            <td className="mtable-bar"><div><i style={{ width: `${r.n ? Math.max(1.5, r.reach * 100) : 0}%` }} /></div></td>
            <td className="num">{r.n || "none"}</td><td className="num">{r.n ? r.usd : ""}</td><td className="num cad">{r.n ? r.cad : ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
