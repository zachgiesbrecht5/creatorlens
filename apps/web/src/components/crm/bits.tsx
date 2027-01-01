import Link from "next/link";
import { initials } from "@/lib/crm-format";

/** A creator's or teammate's face; initials when there's no photo. */
export function Face({ src, name, className }: { src: string | null | undefined; name: string; className?: string }) {
  return src ? <img src={src} alt="" className={className} loading="lazy" /> : <span className={`face-blank ${className || ""}`} aria-hidden>{initials(name)}</span>;
}
/** A few words beside a deal. Red when it's late, amber when it's waiting on someone, grey otherwise. */
export function Tag({ tone, children }: { tone?: "late" | "soon" | "ok" | null; children?: React.ReactNode }) {
  return <span className="tag" data-tone={tone === "late" || tone === "soon" ? tone : undefined}>{children}</span>;
}

type Pulse = { mailNote: string | null; sheetsNote: string | null; mailCheckedAt: string | null; sheetsSyncedAt: string | null; lastRunAt: string | null };
const ago = (iso: string | null) => { if (!iso) return "not yet"; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

/**
 * The top of every deals page: its title, whatever belongs beside it, and one dot for the automation, green while it's
 * reading. The tabs are for phones; on a computer the same links are in the menu on the left.
 */
export function CrmTop({ tab, status, face, title, sub, children }: { tab: "deals" | "leaderboard" | "creators" | "plan"; status: Pulse; face?: React.ReactNode; title?: React.ReactNode; sub?: React.ReactNode; children?: React.ReactNode }) {
  const stale = (iso: string | null, mins: number) => !iso || Date.now() - new Date(iso).getTime() > mins * 60000;
  const state = status.mailNote || status.sheetsNote ? "warn" : stale(status.mailCheckedAt, 30) || stale(status.sheetsSyncedAt, 90) ? "off" : "ok";
  const label = state === "warn" ? "Sync needs a look" : state === "off" ? "Sync is behind" : "Up to date";
  return (
    <div className="crm-top">
      <nav className="crm-tabs" aria-label="Deals sections">
        <Link href="/crm" aria-current={tab === "deals" ? "page" : undefined}>Deals</Link>
        <Link href="/crm/leaderboard" aria-current={tab === "leaderboard" ? "page" : undefined}>Leaderboard</Link>
        <Link href="/crm/creators" aria-current={tab === "creators" ? "page" : undefined}>Creators</Link>
        <Link href="/crm/plan" aria-current={tab === "plan" ? "page" : undefined}>Plan</Link>
      </nav>
      <div className="crm-head">
        {title && <div className="crm-title">{face}<div><h1>{title}</h1>{sub && <p className="lb-sub">{sub}</p>}</div></div>}
        <div className="crm-side">
          {children}
          <span className="sync" data-state={state} title={`Inbox read ${ago(status.mailCheckedAt)}. Trackers read ${ago(status.sheetsSyncedAt)}.`}><i aria-hidden />{label}</span>
        </div>
      </div>
    </div>
  );
}
