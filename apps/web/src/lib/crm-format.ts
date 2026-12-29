// Client-safe CRM vocabulary and formatting (no server imports, no engine barrel).
export type Stage = "negotiating" | "booked" | "production" | "live" | "invoiced" | "paid" | "paid_out" | "lost";
export const STAGES: Stage[] = ["negotiating", "booked", "production", "live", "invoiced", "paid", "paid_out"];
export const STAGE_LABEL: Record<Stage, string> = { negotiating: "Negotiating", booked: "Booked", production: "In production", live: "Live", invoiced: "Invoiced", paid: "Brand paid", paid_out: "Paid out", lost: "Lost" };

export type DealView = {
  id: string; brand: string; brandShort: string; creatorId: string; creatorName: string; creatorFirst: string; avatar: string | null;
  ownerId: string | null; ownerName: string | null; stage: Stage; status: string; title: string | null; deliverables: string | null; usage: string | null; notes: string | null;
  due_at: string | null; go_live_at: string | null; live_at: string | null; live_url: string | null; rate: number | null; fee: number | null; commission: number | null; currency: string;
  net_terms: number | null; invoice_sent_at: string | null; payment_due_at: string | null; brand_paid_at: string | null; paid_at: string | null; booked_at: string | null; accepted_at: string | null;
  booked_month: string | null; project_month: string | null; ledger_status: string | null; sources: string[]; thread_url: string | null; contact_email: string | null;
  flag: { tone: "late" | "soon" | "ok"; text: string } | null; created_at: string; last_activity_at: string | null; lost_reason: string | null; canEdit: boolean;
  /** booked in the trackers or on the board, but with no signing date the leaderboard isn't counting it yet */
  uncounted: boolean;
};
/** The few words a deal's line gets, and only when there's something to say: late, waiting, unsigned. */
export function dealNote(d: Pick<DealView, "stage" | "flag" | "uncounted" | "accepted_at" | "lost_reason">): { tone?: "late" | "soon" | "ok"; text: string } | null {
  if (d.stage === "lost") return { text: d.lost_reason === "Removed" ? "removed" : d.lost_reason || "" };
  if (d.flag?.tone === "late" || d.flag?.tone === "soon") return d.flag;
  if (d.uncounted) return { tone: "soon", text: "unsigned" };
  if (d.stage === "negotiating" && d.accepted_at) return { text: "said yes" };
  return d.flag;
}
export type PendingView = {
  id: string; kind: string; summary: string; brand: string | null; creatorId: string | null; creatorName: string | null; occurred_at: string; url: string | null;
  payload: Record<string, any>; candidates: { id: string; label: string }[]; ownerName: string | null;
};
export type NudgeView = { id: string; kind: string; title: string; detail: string | null; severity: number; projectId: string | null; creatorId: string | null; userId: string; userName: string | null; mine: boolean; created_at: string };
export type Person = { id: string; name: string; first: string; admin: boolean; avatar: string | null };
export type CreatorLite = { id: string; name: string; first: string; handle: string | null; avatar: string | null; managerId: string | null; active: boolean };

export function money(n: number | null | undefined, currency = "USD", cents = false): string {
  if (n == null || !isFinite(Number(n))) return "";
  return `${({ CAD: "CA$", EUR: "€", GBP: "£", AUD: "A$" } as Record<string, string>)[currency] || "$"}${Number(n).toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;
}
/** $12.4k / $1.2M for tight spaces. */
export function moneyShort(n: number | null | undefined): string {
  const v = Number(n || 0);
  if (v >= 1e6) return `$${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1e4) return `$${Math.round(v / 1e3)}k`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${Math.round(v)}`;
}
const d = (iso: string) => new Date(iso.length <= 10 ? iso + "T12:00:00Z" : iso);
/** "Dec 4". A plain date prints as written; a moment in time prints in `tz` (the viewer's own zone when left out). */
export const day = (iso: string | null | undefined, year = false, tz?: string) => (iso ? d(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: iso.length <= 10 ? "UTC" : tz }) : "");
export const monthName = (iso: string | null | undefined, long = false) => (iso ? d(iso.slice(0, 7) + "-15").toLocaleDateString("en-US", { month: long ? "long" : "short", timeZone: "UTC" }) : "");
export const timeOf = (iso: string, tz?: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
export const dayTime = (iso: string, tz?: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz });
export const initials = (name: string) => name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

// ── the revenue queue ─────────────────────────────────────────────────────
export type PlayKind = "recover" | "renew" | "expand" | "acquire" | "grow";
export const PLAY_KINDS: PlayKind[] = ["recover", "renew", "grow", "expand", "acquire"];
export const KIND_LABEL: Record<PlayKind, string> = { recover: "Answer and close", renew: "Bring back", grow: "Make it bigger", expand: "Introduce someone new", acquire: "New brands" };
export const KIND_HINT: Record<PlayKind, string> = { recover: "Talks already open, and deals nobody has signed", renew: "They've paid before", grow: "Same buyer, one larger agreement", expand: "They know us, not this creator", acquire: "Paying creators like ours right now" };
/** Where a figure on the queue comes from. Nothing on it is an estimate, so every amount says who wrote it down. */
export const BASIS_LABEL: Record<string, string> = { signed: "signed", offered: "their offer", contract_price: "price in the contract", last_paid: "last paid", asked: "our ask", none: "" };
export const CREATOR_OK: Record<string, string> = { unknown: "Not asked", asked: "Asked, no answer yet", yes: "Yes", no: "No", not_needed: "No need to ask" };
export type PlayStatus = "open" | "waiting" | "won" | "lost" | "dropped" | "cleared";
export type PlayView = {
  id: string; kind: PlayKind; origin: string; title: string; why: string | null; brand: string; creatorId: string | null; creatorName: string | null; creatorFirst: string | null; ownerId: string | null; ownerFirst: string | null;
  due: string | null; dueText: string; dueTone: "late" | "soon" | null; amount: number | null; currency: string; basis: string;
  contact: { name: string | null; title: string | null; email: string | null; note: string | null }; creatorOk: string; creatorOkNote: string | null;
  facts: { text: string; date?: string | null; url?: string | null }[]; gaps: string[]; status: PlayStatus; statusAt: string; followUps: number; snoozed: string | null; note: string | null;
  threadUrl: string | null; dealId: string | null; createdAt: string;
  /** an agreement that closes this brand to this creator right now */
  closed: string | null;
  /** what it turned into, once it's signed */
  won: { dealId: string; amount: number | null; currency: string } | null;
  /** set when the line comes from a reminder instead of the queue: it's cleared by the deal itself */
  nudgeId?: string;
};
export type DraftView = { key: string; subject: string; to: string; sendAt: string | null; writtenAt: string; flags: { code: string; text: string }[]; url: string };
export type Strategy = {
  quarter?: string; line?: string; goals?: PlanLine[]; dates?: PlanLine[]; audience?: PlanLine[]; works?: PlanLine[]; sell?: PlanLine[]; avoid?: PlanLine[]; ask?: string[];
  comps?: { platform: string; handle: string }[]; no_brands?: string[]; updated_at?: string;
};
export type PlanLine = { text: string; date?: string | null; url?: string | null };
