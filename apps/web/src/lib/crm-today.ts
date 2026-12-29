// Server side of Today and the queue: whose move each line is, what it's worth on paper, and the four numbers at the top.
import { supabaseAdmin } from "@/lib/supabase";
import { blockedBy, comparePlays, daysBetween, dueBucket, brandSimilarity, type Term } from "@creatorlens/engine";
import { bookedMonthOf, inBoth, loadBooked, type BookedLine, type CrmData, type CrmUser } from "@/lib/crm";
import { day, money, type DealView, type DraftView, type NudgeView, type PlayKind, type PlayStatus, type PlayView } from "@/lib/crm-format";

const mail = (email: string | null | undefined, box: string, thread: string) => (email ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#${box}/${thread}` : null);

export async function loadTerms(orgId: string, creatorId?: string): Promise<Term[]> {
  let q = supabaseAdmin().from("crm_terms").select("id,roster_creator_id,brand,kind,what,rivals,keywords,starts_on,ends_on,ends_note,basis,source_name,source_url,price,currency,note").eq("org_id", orgId).limit(1000);
  if (creatorId) q = q.eq("roster_creator_id", creatorId);
  const { data } = await q;
  return (data || []).map((t) => ({ ...t, price: t.price == null ? null : Number(t.price) })) as (Term & { ends_note: string | null })[];
}

function dueWords(due: string | null, today: string): { text: string; tone: PlayView["dueTone"] } {
  if (!due) return { text: "", tone: null };
  const n = daysBetween(today, due);
  if (n < 0) return { text: n === -1 ? "yesterday" : `${-n} days late`, tone: "late" };
  return n === 0 ? { text: "today", tone: "soon" } : { text: n === 1 ? "tomorrow" : day(due), tone: null };
}

/** Every line this person may see: their own, their creators', or all of them for owners. Closed ones for the last 120 days. */
export async function loadPlays(me: CrmUser, data: CrmData, opts: { creatorId?: string } = {}): Promise<PlayView[]> {
  const sb = supabaseAdmin(); const since = new Date(Date.now() - 120 * 864e5).toISOString();
  let q = sb.from("crm_plays").select("*").eq("org_id", me.orgId).or(`status.in.(open,waiting),status_at.gte."${since}"`).limit(1000);
  if (opts.creatorId) q = q.eq("roster_creator_id", opts.creatorId);
  const [{ data: rows }, terms] = await Promise.all([q, loadTerms(me.orgId, opts.creatorId)]);
  const creator = new Map(data.creators.map((c) => [c.id, c])), person = new Map(data.people.map((p) => [p.id, p])), deal = new Map(data.deals.map((d) => [d.id, d]));
  const wonIds = (rows || []).map((r) => r.won_project_id).filter((id) => id && !deal.has(id));
  const { data: others } = wonIds.length ? await sb.from("projects").select("id,brand_rate,currency").in("id", wonIds) : { data: [] as { id: string; brand_rate: number | null; currency: string }[] };
  return (rows || []).filter((r) => me.admin || r.owner_id === me.id || creator.get(r.roster_creator_id)?.managerId === me.id).map((r): PlayView => {
    const c = r.roster_creator_id ? creator.get(r.roster_creator_id) : undefined; const due = dueWords(r.due_on, me.today); const w = r.won_project_id ? deal.get(r.won_project_id) || (others || []).find((d) => d.id === r.won_project_id) : null;
    const block = r.roster_creator_id && ["open", "waiting"].includes(r.status) ? blockedBy(terms, r.roster_creator_id, r.brand, me.today) : null;
    return {
      id: r.id, kind: r.kind as PlayKind, origin: r.origin, title: r.title, why: r.why, brand: r.brand, creatorId: r.roster_creator_id, creatorName: c?.name || null, creatorFirst: c?.first || null, ownerId: r.owner_id, ownerFirst: r.owner_id ? person.get(r.owner_id)?.first || null : null,
      due: r.due_on, dueText: due.text, dueTone: due.tone, amount: r.amount == null ? null : Number(r.amount), currency: r.currency || "USD", basis: r.amount_basis,
      contact: { name: r.contact_name, title: r.contact_title, email: r.contact_email, note: r.contact_note }, creatorOk: r.creator_ok, creatorOkNote: r.creator_ok_note, facts: r.facts || [], gaps: r.gaps || [], status: r.status as PlayStatus, statusAt: r.status_at, followUps: r.follow_ups,
      snoozed: r.snoozed_until && r.snoozed_until > me.today ? r.snoozed_until : null, note: r.note, threadUrl: r.thread_id ? mail(me.mailbox, "all", r.thread_id) : null, dealId: r.project_id && deal.has(r.project_id) ? r.project_id : null, createdAt: r.created_at,
      closed: block ? `${c?.first || "They're"} is closed to ${block.what.replace(/^./, (x) => x.toLowerCase())}${block.ends_on ? ` until ${day(block.ends_on, block.ends_on.slice(0, 4) !== me.today.slice(0, 4))}` : ""} (${block.brand})` : null,
      won: r.won_project_id ? { dealId: r.won_project_id, amount: w ? ("rate" in w ? w.rate : w.brand_rate == null ? null : Number(w.brand_rate)) : null, currency: w?.currency || "USD" } : null,
    };
  });
}

/** Work order: due first, then money in writing, then size. The page never shows a score, because there isn't one. */
export const inOrder = (list: PlayView[], today: string, fx: number) => [...list].sort((a, b) => comparePlays({ due_on: a.due, amount: a.amount, currency: a.currency, amount_basis: a.basis as any }, { due_on: b.due, amount: b.amount, currency: b.currency, amount_basis: b.basis as any }, today, fx));

/** A deal that was agreed and isn't signed reads like any other move, so it sits in the same list instead of a second one. */
function unsigned(n: NudgeView & { userId: string }, d: DealView | undefined, today: string, creatorFirst: string | null): PlayView | null {
  if (!d) return null;
  const since = d.accepted_at ? d.accepted_at.slice(0, 10) : null;
  return {
    id: n.id, nudgeId: n.id, kind: "recover", origin: "auto", title: `Get ${d.brandShort} signed for ${d.creatorFirst}`, why: since ? `Agreed ${day(since)}. No signed contract on file.` : "Agreed. No signed contract on file.", brand: d.brandShort, creatorId: d.creatorId, creatorName: d.creatorName, creatorFirst: creatorFirst || d.creatorFirst, ownerId: n.userId, ownerFirst: n.userName,
    due: today, dueText: "today", dueTone: "soon", amount: d.rate, currency: d.currency, basis: d.rate ? "offered" : "none", contact: { name: null, title: null, email: d.contact_email, note: null }, creatorOk: "yes", creatorOkNote: null, facts: [], gaps: [], status: "open", statusAt: n.created_at, followUps: 0,
    snoozed: null, note: null, threadUrl: d.thread_url, dealId: d.id, createdAt: n.created_at, closed: null, won: null,
  };
}

export type Desk = { first: PlayView[]; next: PlayView[]; waiting: PlayView[]; snoozed: number; paperwork: NudgeView[]; quiet: NudgeView[]; records: NudgeView[]; gaps: { creatorId: string; name: string; what: string }[] };
const PAPER = ["payment_late", "payout_due", "invoice_missing", "content_overdue", "content_due"];
/** One person's day: five things to do first, what follows, the paperwork, and what's with the other side. */
export function deskFor(personId: string, me: CrmUser, data: CrmData, plays: PlayView[], fx: number): Desk {
  const deal = new Map(data.deals.map((d) => [d.id, d])); const mine = plays.filter((p) => p.ownerId === personId); const live = mine.filter((p) => p.status === "open" && !p.snoozed);
  const nudges = data.nudges.filter((n) => n.userId === personId);
  const covered = (d: DealView | undefined) => !!d && plays.some((p) => ["open", "waiting"].includes(p.status) && (p.dealId === d.id || (p.creatorId === d.creatorId && brandSimilarity(p.brand, d.brandShort) >= 0.75)));
  const sign = nudges.filter((n) => n.kind === "contract_wait" && !covered(deal.get(n.projectId || ""))).map((n) => unsigned(n, deal.get(n.projectId || ""), me.today, null)).filter(Boolean) as PlayView[];
  // a bill to send can already be a line in the list, with who to send it to
  const billing = new Set(plays.filter((p) => p.kind === "recover" && ["open", "waiting"].includes(p.status) && p.dealId).map((p) => p.dealId));
  const list = inOrder([...live, ...sign], me.today, fx); const now = list.filter((p) => dueBucket(p.due, me.today) === 0);
  const first = (now.length >= 5 ? now : list).slice(0, 5); const ids = new Set(first.map((p) => p.id));
  return {
    first, next: list.filter((p) => !ids.has(p.id)), waiting: mine.filter((p) => p.status === "waiting").sort((a, b) => a.statusAt.localeCompare(b.statusAt)), snoozed: mine.filter((p) => p.status === "open" && p.snoozed).length,
    records: nudges.filter((n) => n.kind === "check"), paperwork: nudges.filter((n) => PAPER.includes(n.kind) && !(n.kind === "invoice_missing" && billing.has(n.projectId))), quiet: nudges.filter((n) => n.kind === "stalled" && !covered(deal.get(n.projectId || ""))),
    gaps: nudges.filter((n) => n.kind === "no_deal" && n.creatorId).map((n) => ({ creatorId: n.creatorId!, name: data.creators.find((c) => c.id === n.creatorId)?.name || "Creator", what: n.title })),
  };
}

export type Numbers = { goal: number; year: number; booked: number; started: boolean; unsigned: { n: number; usd: number }; average: { now: number; was: number; n: number }; won: { n: number; usd: number }; since: string | null };
/** The four numbers: the year against its goal, what's agreed and unsigned, the size of a deal, and what this list has turned into. */
export async function deskNumbers(me: CrmUser, data: CrmData, plays: PlayView[], fx: number, personId: string | null): Promise<Numbers> {
  const booked = await loadBooked(me, data.creators); const usd = (l: { amount: number | null; currency: string }[]) => inBoth(l, fx).usd; const amounts = (l: BookedLine[]) => l.map((b) => ({ amount: b.rate, currency: b.currency }));
  const year = Number(me.settings.plan?.year) || 2027, goal = Number(me.settings.revenue_goal_usd) || 2_000_000; const month = me.today.slice(0, 7);
  const back = (from: number, n: number) => new Set(Array.from({ length: n }, (_, i) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 - from - i, 1)).toISOString().slice(0, 7)));
  const size = (months: Set<string>) => { const l = booked.filter((b) => b.rate && months.has(bookedMonthOf(b, me) || "")); return { n: l.length, avg: l.length ? Math.round(usd(amounts(l)) / l.length) : 0 }; };
  const now = size(back(0, 3)), was = size(back(3, 3)); const own = (id: string | null) => !personId || id === personId;
  // a yes from the creator and no signature on file, whether or not the booking tracker already counts it
  const here = new Set(data.creators.filter((c) => c.active).map((c) => c.id));
  const waiting = data.deals.filter((d) => own(d.ownerId) && here.has(d.creatorId) && d.accepted_at && !d.booked_at && ["negotiating", "booked", "production"].includes(d.stage));
  const won = plays.filter((p) => p.status === "won" && own(p.ownerId));
  return {
    goal, year, started: Number(me.today.slice(0, 4)) >= year, booked: usd(amounts(booked.filter((b) => (bookedMonthOf(b, me) || "").startsWith(String(year))))), unsigned: { n: waiting.length, usd: usd(waiting.map((d) => ({ amount: d.rate, currency: d.currency }))) },
    average: { now: now.avg, was: was.avg, n: now.n }, won: { n: won.length, usd: usd(won.map((p) => ({ amount: p.won?.amount ?? null, currency: p.won?.currency || "USD" }))) }, since: plays.length ? plays.reduce((a, p) => (p.createdAt < a ? p.createdAt : a), plays[0].createdAt).slice(0, 10) : null,
  };
}

/**
 * Emails that will send themselves, then drafts with something wrong. A mailbox is personal: a teammate's is only read once
 * they've switched it on, each person sees their own lines, and an owner looking at someone else's day gets the count.
 */
export async function loadDrafts(me: CrmUser, personId: string): Promise<{ on: boolean; optional: boolean; planned: DraftView[]; fix: DraftView[]; read: number; hidden: number; old: number }> {
  const sb = supabaseAdmin(); const own = personId === me.id; const house = personId === (me.settings.mailbox_user_id || me.ownerId);
  const on = house || ((me.settings.drafts_for as string[]) || []).includes(personId); if (!on) return { on, optional: true, planned: [], fix: [], read: 0, hidden: 0, old: 0 };
  const [{ data: rows }, { data: box }] = await Promise.all([
    sb.from("crm_drafts").select("user_id,draft_id,message_id,thread_id,to_emails,subject,written_at,send_at,flags,hidden").eq("org_id", me.orgId).eq("user_id", personId).order("written_at", { ascending: false }).limit(2000),
    sb.from("profiles").select("email").eq("id", personId).maybeSingle(),
  ]);
  const view = (r: any): DraftView => ({ key: `${r.user_id}|${r.draft_id}`, subject: r.subject || "No subject", to: r.to_emails?.length ? `${r.to_emails[0]}${r.to_emails.length > 1 ? ` +${r.to_emails.length - 1}` : ""}` : "nobody", sendAt: r.send_at, writtenAt: r.written_at, flags: r.flags || [], url: mail(box?.email, r.send_at ? "scheduled" : "all", r.thread_id || r.message_id) || "https://mail.google.com" });
  const planned = (rows || []).filter((r) => r.send_at && new Date(r.send_at).getTime() > Date.now()).sort((a, b) => String(a.send_at).localeCompare(String(b.send_at))).map(view);
  const weight = (d: DraftView) => Math.min(...d.flags.map((f) => ["left_creator", "exclusive", "dead_address", "own_address", "no_recipient", "blanks", "outdated", "answered", "twin", "old"].indexOf(f.code)));
  const flagged = (rows || []).filter((r) => !r.send_at && !r.hidden && (r.flags || []).length); const wrong = flagged.filter((r) => r.flags.some((f: { code: string }) => f.code !== "old"));      // being old is a reason to reread it, not a mistake in it
  const old = flagged.length - wrong.length; const fix = wrong.map(view).sort((a, b) => weight(a) - weight(b) || b.writtenAt.localeCompare(a.writtenAt));
  return own ? { on, optional: !house, planned, fix, read: (rows || []).length, hidden: 0, old } : { on, optional: !house, planned: [], fix: [], read: (rows || []).length, hidden: planned.length + fix.length, old: 0 };
}

/** "$212,000 in writing": signed, offered by the brand, or priced in a contract. Asks and past prices aren't counted. */
export const inWriting = (list: PlayView[], fx: number) => { const l = list.filter((p) => ["signed", "offered", "contract_price"].includes(p.basis) && p.amount); return { n: l.length, text: money(inBoth(l.map((p) => ({ amount: p.amount, currency: p.currency })), fx).usd) }; };
