import Link from "next/link";
import { favicon, initials } from "@/lib/crm-format";

/** A creator's or teammate's face; initials when there's no photo. */
export function Face({ src, name, className }: { src: string | null | undefined; name: string; className?: string }) {
  return src ? <img src={src} alt="" className={className} loading="lazy" /> : <span className={`face-blank ${className || ""}`} aria-hidden>{initials(name)}</span>;
}
/** A brand's mark (its site icon); first letter when the brand isn't in the index. */
export function Mark({ domain, name }: { domain: string | null; name: string }) {
  const src = favicon(domain);
  return src ? <img src={src} alt="" loading="lazy" /> : <span className="mark-blank" aria-hidden>{name.trim()[0]?.toUpperCase() || "?"}</span>;
}
export function Stamp({ tone, children }: { tone: "late" | "soon" | "paid" | "blue"; children: React.ReactNode }) {
  return <span className="stamp" data-tone={tone}>{children}</span>;
}

type Pulse = { mailNote: string | null; sheetsNote: string | null; mailCheckedAt: string | null; sheetsSyncedAt: string | null; lastRunAt: string | null };
const ago = (iso: string | null) => { if (!iso) return null; const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000)); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

/** Tabs, and a one-line pulse of what the automation last did. */
export function CrmTop({ tab, status, children }: { tab: "deals" | "leaderboard" | "creators"; status: Pulse; children?: React.ReactNode }) {
  const stale = (iso: string | null, mins: number) => !iso || Date.now() - new Date(iso).getTime() > mins * 60000;
  return (
    <div className="crm-top">
      <nav className="crm-tabs" aria-label="Deals sections">
        <Link href="/crm" aria-current={tab === "deals" ? "page" : undefined}>Deals</Link>
        <Link href="/crm/leaderboard" aria-current={tab === "leaderboard" ? "page" : undefined}>Leaderboard</Link>
        <Link href="/crm/creators" aria-current={tab === "creators" ? "page" : undefined}>Creators</Link>
      </nav>
      <div className="crm-pulse">
        <span title={status.mailNote || "Reads the team inbox every few minutes. Read-only."}><i className={status.mailNote ? "warn" : stale(status.mailCheckedAt, 30) ? "off" : ""} />Inbox read {ago(status.mailCheckedAt) || "not yet"}</span>
        <span title={status.sheetsNote || "Brand Deal Tracker, Invoice + Payment Tracker and each creator's project tracker"}><i className={status.sheetsNote ? "warn" : stale(status.sheetsSyncedAt, 90) ? "off" : ""} />Trackers read {ago(status.sheetsSyncedAt) || "not yet"}</span>
        {children}
      </div>
    </div>
  );
}
