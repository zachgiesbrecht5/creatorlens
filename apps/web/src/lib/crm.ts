// CRM data for the house team. Server only: everything goes through the service role
// after the access check, and each person is handed only what they're allowed to see.
//   admins (the owners)  -> every deal, every nudge
//   managers             -> deals they own or whose creator they manage, their own nudges, the leaderboard totals
//   creators / outsiders -> nothing here
import { currentAccess, supabaseAdmin } from "@/lib/supabase";
import { dealStage, brandCore, localDate, daysBetween, paymentDue, occurrences, weekStart, monthStart } from "@creatorlens/engine";
import type { DealView, PendingView, NudgeView, Person, CreatorLite, Stage } from "@/lib/crm-format";
import { STAGE_LABEL, money, day } from "@/lib/crm-format";

export type CrmUser = { id: string; name: string; email: string; orgId: string; ownerId: string; admin: boolean; settings: Record<string, any>; tz: string; today: string; mailbox: string | null };

/** The signed-in person, if they're on the house team and the CRM is set up. */
export async function crmUser(): Promise<CrmUser | null> {
  const { profile, insider, admin } = await currentAccess();
  if (!profile || !insider) return null;
  const sb = supabaseAdmin();
  // A roster creator's login is marked as a creator the first time any page loads for them. Until that has
  // happened their account looks like a teammate's, so check the roster here too: a creator never gets the desk.
  if (!admin) {
    const email = String(profile.email || "").trim();
    const [{ data: byId }, { data: byEmail }] = await Promise.all([
      sb.from("roster_creators").select("id").eq("creator_user_id", profile.id).limit(1),
      email ? sb.from("roster_creators").select("id").ilike("creator_email", email.replace(/[%_\\]/g, "\\$&")).limit(1) : Promise.resolve({ data: [] as { id: string }[] }),
    ]);
    if (byId?.length || byEmail?.length) return null;
  }
  const { data: org } = await sb.from("orgs").select("id,owner_id,crm").eq("is_house", true).limit(1).maybeSingle();
  if (!org?.owner_id || !org.crm || !Object.keys(org.crm).length) return null;
  if (!admin && profile.org_id !== org.id) return null;
  const tz = org.crm.tz || "America/Vancouver";
  const { data: mb } = await sb.from("profiles").select("email").eq("id", org.crm.mailbox_user_id || org.owner_id).maybeSingle();
  return { id: profile.id, name: profile.full_name || profile.email, email: profile.email, orgId: org.id, ownerId: org.owner_id, admin, settings: org.crm, tz, today: localDate(new Date(), tz), mailbox: mb?.email || null };
}

const DEAL_COLS = "id,roster_creator_id,owner_id,brand,brand_id,title,deliverables,usage,notes,status,due_at,go_live_at,live_at,live_url,fee,brand_rate,commission,currency,net_terms,invoice_sent_at,payment_due_at,brand_paid_at,paid_at,booked_at,accepted_at,booked_month,project_month,ledger_status,tracker_ref,bookings_ref,ledger_ref,source,thread_id,contact_email,created_at,last_activity_at,lost_reason";
const first = (n: string) => n.split(/\s+/)[0];
const brandKey = (name: string) => name.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9]/g, "");
const num = (v: unknown) => (v == null ? null : Number(v));

function flagOf(d: any, stage: Stage, today: string): DealView["flag"] {
  if (stage === "invoiced") {
    const due = paymentDue(d); const late = due ? daysBetween(due, today) : /overdue|late/i.test(d.ledger_status || "") ? 1 : null;
    if (late != null && late > 0) return { tone: "late", text: due ? `${late}d late` : "overdue" };
    if (due && late != null && late >= -7) return { tone: "soon", text: late === 0 ? "due today" : `due ${day(due)}` };
    return due ? { tone: "ok", text: `due ${day(due)}` } : null;
  }
  if (stage === "booked" || stage === "production") {
    // booked for a month that ended six weeks ago or more, and nothing has moved since: worth asking what became of it
    if (!d.due_at) return d.project_month && daysBetween(d.project_month, today) > 75 ? { tone: "soon", text: "still on?" } : null;
    const over = daysBetween(d.due_at, today);
    if (over > 0) return over > 60 ? { tone: "soon", text: "still on?" } : { tone: "late", text: `${over}d overdue` };
    return over >= -3 ? { tone: "soon", text: over === 0 ? "due today" : `due ${day(d.due_at)}` } : { tone: "ok", text: `due ${day(d.due_at)}` };
  }
  if (stage === "paid" && d.brand_paid_at) { const n = daysBetween(d.brand_paid_at, today); return n >= 5 ? { tone: "late", text: "payout owed" } : { tone: "ok", text: `paid ${day(d.brand_paid_at)}` }; }
  if (stage === "live" && d.live_at && !d.invoice_sent_at) { const n = daysBetween(d.live_at, today); return n >= 7 && n <= 90 ? { tone: "soon", text: "invoice it" } : null; }
  if (stage === "negotiating") { const last = (d.last_activity_at || d.created_at || "").slice(0, 10); const n = last ? daysBetween(last, today) : 0; return n >= 5 && n <= 45 ? { tone: "soon", text: `quiet ${n}d` } : null; }
  return null;
}

export type CrmData = {
  me: CrmUser; people: Person[]; creators: CreatorLite[]; deals: DealView[]; allDealCount: number; pending: PendingView[]; nudges: NudgeView[];
  status: { mailNote: string | null; sheetsNote: string | null; mailCheckedAt: string | null; sheetsSyncedAt: string | null; unmatched: string[]; lastRunAt: string | null; pushEnabled: boolean };
};

export async function loadCrm(me: CrmUser): Promise<CrmData> {
  const sb = supabaseAdmin();
  const [{ data: roster }, { data: team }, { data: rows }, { data: pend }, { data: nud }] = await Promise.all([
    sb.from("roster_creators").select("id,name,handle,avatar_url,manager_id,crm_status").eq("user_id", me.ownerId).order("name"),
    sb.from("profiles").select("id,email,full_name,avatar_url,plan,role").eq("org_id", me.orgId),
    sb.from("projects").select(DEAL_COLS).eq("org_id", me.orgId).order("created_at", { ascending: false }).limit(3000),
    sb.from("crm_events").select("id,kind,summary,brand,roster_creator_id,owner_id,occurred_at,evidence_url,payload").eq("org_id", me.orgId).eq("status", "pending").order("occurred_at", { ascending: false }).limit(60),
    sb.from("crm_nudges").select("id,user_id,kind,title,detail,severity,project_id,roster_creator_id,snoozed_until,created_at").eq("org_id", me.orgId).eq("status", "open").order("severity", { ascending: false }).order("created_at", { ascending: false }).limit(400),
  ]);
  const people: Person[] = (team || []).filter((p) => p.role !== "creator").map((p) => ({ id: p.id, name: p.full_name || p.email, first: first(p.full_name || p.email), admin: p.plan === "admin", avatar: p.avatar_url || null }));
  const person = new Map(people.map((p) => [p.id, p]));
  const creators: CreatorLite[] = (roster || []).map((r) => ({ id: r.id, name: r.name, first: first(r.name), handle: r.handle, avatar: r.avatar_url, managerId: r.manager_id, active: r.crm_status === "active" }));
  const creator = new Map(creators.map((c) => [c.id, c]));
  const mine = (d: any) => me.admin || d.owner_id === me.id || creator.get(d.roster_creator_id)?.managerId === me.id;

  // a deal folded into another one is kept only so its tracker rows don't come back as a new deal; it's never shown
  const visible = (rows || []).filter((d) => mine(d) && !/^merged\b/i.test(d.lost_reason || ""));
  const keys = [...new Set(visible.map((d) => brandKey(brandCore(d.brand))).filter(Boolean))];
  const domains = new Map<string, string>();
  for (let i = 0; i < keys.length; i += 150) {
    const { data: bs } = await sb.from("brands").select("key,domain,website").in("key", keys.slice(i, i + 150));
    for (const b of bs || []) { const dom = b.domain || (b.website ? String(b.website).replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "") : null); if (dom) domains.set(b.key, dom); }
  }
  const thread = (id: string | null) => (id && me.mailbox ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(me.mailbox)}#all/${id}` : null);
  const deals: DealView[] = visible.map((d) => {
    const stage = dealStage(d) as Stage; const c = creator.get(d.roster_creator_id); const short = brandCore(d.brand);
    // A creator's own tracker often carries the deal's whole rate where their cut should be. When the cut and
    // Rootfor's share add up to more than the brand pays, the cut is what's left after the share.
    const rate = num(d.brand_rate), share = num(d.commission); let cut = num(d.fee);
    if (rate != null && share != null && cut != null && share > 0 && cut + share > rate + 0.5) cut = Math.max(0, +(rate - share).toFixed(2));
    if (cut == null && rate != null && share != null) cut = Math.max(0, +(rate - share).toFixed(2));      // the tracker left it blank: what's left after Rootfor's share
    return {
      id: d.id, brand: d.brand, brandShort: short, domain: domains.get(brandKey(short)) || null, creatorId: d.roster_creator_id, creatorName: c?.name || "Creator", creatorFirst: c?.first || "Creator", avatar: c?.avatar || null,
      ownerId: d.owner_id, ownerName: d.owner_id ? person.get(d.owner_id)?.first || null : null, stage, status: d.status, title: d.title, deliverables: d.deliverables, usage: d.usage, notes: d.notes,
      due_at: d.due_at, go_live_at: d.go_live_at, live_at: d.live_at, live_url: d.live_url, rate, fee: cut, commission: share, currency: d.currency || "USD",
      net_terms: d.net_terms, invoice_sent_at: d.invoice_sent_at, payment_due_at: d.payment_due_at, brand_paid_at: d.brand_paid_at, paid_at: d.paid_at, booked_at: d.booked_at, accepted_at: d.accepted_at, booked_month: d.booked_month,
      project_month: d.project_month, ledger_status: d.ledger_status, sources: [d.tracker_ref ? "Project tracker" : null, d.bookings_ref ? "Brand Deal Tracker" : null, d.ledger_ref ? "Payment tracker" : null, d.thread_id ? "Inbox" : null, d.source === "manual" ? "Added by hand" : null].filter(Boolean) as string[],
      thread_url: thread(d.thread_id), contact_email: d.contact_email, flag: flagOf(d, stage, me.today), created_at: d.created_at, last_activity_at: d.last_activity_at, lost_reason: d.lost_reason, canEdit: true,
      uncounted: awaitingContract({ bookedAt: d.booked_at, bookedMonth: d.booked_month, projectMonth: d.project_month, stage, source: d.source, createdAt: d.created_at }, me),
    };
  });
  const dealById = new Map(deals.map((d) => [d.id, d]));
  const pending: PendingView[] = (pend || []).filter((e) => me.admin || e.owner_id === me.id || (e.roster_creator_id && creator.get(e.roster_creator_id)?.managerId === me.id)).map((e) => ({
    // money prints in its own currency, whatever symbol the note was first written with
    id: e.id, kind: e.kind, summary: e.kind === "payment_in" && e.payload?.amount && e.payload?.payer ? `${money(Number(e.payload.amount), e.payload.currency || "USD")} received from ${e.payload.payer}` : e.summary || "", brand: e.brand, creatorId: e.roster_creator_id, creatorName: e.roster_creator_id ? creator.get(e.roster_creator_id)?.name || null : null, occurred_at: e.occurred_at, url: e.evidence_url,
    payload: e.payload || {}, ownerName: e.owner_id ? person.get(e.owner_id)?.first || null : null,
    candidates: ((e.payload?.candidates as string[]) || []).map((id) => dealById.get(id)).filter(Boolean).map((d) => ({ id: d!.id, label: `${d!.brandShort} x ${d!.creatorFirst}${d!.rate ? `, ${money(d!.rate, d!.currency)}` : ""} (${STAGE_LABEL[d!.stage].toLowerCase()})` })),
  }));
  const now = Date.now();
  const nudges: NudgeView[] = (nud || []).filter((n) => (me.admin || n.user_id === me.id) && (!n.snoozed_until || new Date(n.snoozed_until).getTime() < now)).map((n) => ({
    id: n.id, kind: n.kind, title: n.title, detail: n.detail, severity: n.severity, projectId: n.project_id, creatorId: n.roster_creator_id, userName: person.get(n.user_id)?.first || null, mine: n.user_id === me.id, created_at: n.created_at,
  }));
  const s = me.settings;
  const settled = new Set<string>([...((s.sheets_ignored as string[]) || []), ...((s.sheets_matched as string[]) || [])]);
  return {
    me, people, creators, deals, allDealCount: (rows || []).length, pending, nudges,
    status: { mailNote: s.mail_note || null, sheetsNote: s.sheets_note || null, mailCheckedAt: s.mail_checked_at || null, sheetsSyncedAt: s.sheets_synced_at || null, unmatched: ((s.sheets_unmatched as string[]) || []).filter((n) => !settled.has(n)), lastRunAt: s.last_run_at || null, pushEnabled: !!s.push_enabled },
  };
}

/**
 * Merge top-level keys into the CRM settings in one statement, so a goal or a name match saved here can't be
 * dropped by the worker writing its cursors at the same moment (and the other way round).
 */
export async function mergeSettings(orgId: string, patch: Record<string, unknown>): Promise<boolean> {
  const sb = supabaseAdmin();
  const { data: merged, error } = await sb.rpc("crm_settings_merge", { p_org: orgId, p_patch: patch });
  if (!error && merged) return true;
  const { data: org } = await sb.from("orgs").select("crm").eq("id", orgId).single();
  const { error: e2 } = await sb.from("orgs").update({ crm: { ...(org?.crm || {}), ...patch } }).eq("id", orgId);
  return !e2;
}

export type CallView = { id: string; title: string; at: string; ends: string | null; repeating: boolean; creatorId: string | null; brand: string | null; projectId: string | null; ownerName: string | null; guests: string[]; location: string | null; notes: string | null; notesUrl: string | null };
/** Calls in a window, repeating series expanded to their occurrences. */
export async function loadCalls(me: CrmUser, from: Date, to: Date, opts: { creatorId?: string; creators: CreatorLite[]; people: Person[] }): Promise<CallView[]> {
  const sb = supabaseAdmin();
  let q = sb.from("crm_calls").select("*").eq("org_id", me.orgId).eq("status", "confirmed").lte("starts_at", to.toISOString()).order("starts_at", { ascending: false }).limit(400);
  if (opts.creatorId) q = q.eq("roster_creator_id", opts.creatorId);
  const { data } = await q;
  const mgr = new Map(opts.creators.map((c) => [c.id, c.managerId])); const person = new Map(opts.people.map((p) => [p.id, p.first]));
  const out: CallView[] = [];
  for (const c of data || []) {
    if (!me.admin && c.owner_id !== me.id && !(c.roster_creator_id && mgr.get(c.roster_creator_id) === me.id)) continue;
    const start = new Date(c.starts_at); const len = c.ends_at ? new Date(c.ends_at).getTime() - start.getTime() : 30 * 60e3;
    for (const at of occurrences(start, c.rrule, from, to, me.tz, 12))
      out.push({ id: `${c.id}:${at.getTime()}`, title: c.title, at: at.toISOString(), ends: new Date(at.getTime() + len).toISOString(), repeating: !!c.rrule, creatorId: c.roster_creator_id, brand: c.brand, projectId: c.project_id, ownerName: c.owner_id ? person.get(c.owner_id) || null : null, guests: ((c.attendees as any[]) || []).map((a) => a.name || a.email).filter(Boolean).slice(0, 8), location: c.location, notes: c.notes, notesUrl: c.notes_url });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export type Board = { week: { start: string; end: string }; month: { start: string; label: string; goal: number | null } };
export function periods(me: CrmUser): { weekStart: Date; weekEnd: Date; lastWeekStart: Date; monthStart: Date; nextMonthStart: Date } {
  const now = new Date();
  const ws = weekStart(now, me.tz), lws = weekStart(now, me.tz, 1);
  return { weekStart: ws, weekEnd: new Date(ws.getTime() + 7 * 864e5), lastWeekStart: lws, monthStart: monthStart(now, me.tz), nextMonthStart: monthStart(now, me.tz, 1) };
}

/** Can this person change this deal? Admins always; a manager when it's theirs or their creator's. */
export async function canEditDeal(me: CrmUser, dealId: string): Promise<{ deal: any; roster: any } | null> {
  const sb = supabaseAdmin();
  const { data: deal } = await sb.from("projects").select("*").eq("id", dealId).eq("org_id", me.orgId).maybeSingle();
  if (!deal) return null;
  const { data: roster } = await sb.from("roster_creators").select("id,name,manager_id,user_id").eq("id", deal.roster_creator_id).maybeSingle();
  if (!me.admin && deal.owner_id !== me.id && roster?.manager_id !== me.id) return null;
  return { deal, roster };
}

export type BookedLine = { id: string; brand: string; creatorId: string; creatorFirst: string; ownerId: string | null; rate: number | null; commission: number | null; currency: string; bookedAt: string | null; bookedMonth: string | null; projectMonth: string | null; stage: Stage; source: string | null; createdAt: string; mine: boolean };
/**
 * Every deal on the house books that counts as booked, org-wide, for the leaderboard. Everyone on the team sees the
 * totals; the brand and creator on a line are only filled in for deals the viewer could open anyway.
 */
export async function loadBooked(me: CrmUser, creators: CreatorLite[]): Promise<BookedLine[]> {
  const sb = supabaseAdmin();
  const since = new Date(Date.now() - 400 * 864e5).toISOString();
  const cols = "id,brand,roster_creator_id,owner_id,brand_rate,commission,currency,booked_at,booked_month,project_month,source,status,live_at,invoice_sent_at,brand_paid_at,paid_at,ledger_status,lost_reason,created_at";
  const q = () => sb.from("projects").select(cols).eq("org_id", me.orgId).limit(3000);
  // three plain reads, joined here: deals with a signing date or a tracker month, deals sitting at booked,
  // and deals added from the inbox or by hand (the last two are what can be waiting on a contract)
  const [dated, open, added] = await Promise.all([
    q().or(`booked_at.gte."${since}",booked_month.gte."${since.slice(0, 10)}"`),
    q().in("status", ["confirmed", "in_production"]),
    q().in("source", ["inbox", "manual"]).gte("created_at", since),
  ]);
  const data = [...new Map([...(dated.data || []), ...(open.data || []), ...(added.data || [])].map((d) => [d.id, d])).values()];
  const c = new Map(creators.map((x) => [x.id, x]));
  return data.map((d) => ({ d, st: dealStage(d) as Stage })).filter(({ st }) => st !== "lost" && st !== "negotiating").map(({ d, st }) => {
    const mine = me.admin || d.owner_id === me.id || c.get(d.roster_creator_id)?.managerId === me.id;
    return { id: d.id, brand: mine ? brandCore(d.brand) : "", creatorId: d.roster_creator_id, creatorFirst: mine ? c.get(d.roster_creator_id)?.first || "" : "", ownerId: d.owner_id, rate: num(d.brand_rate), commission: num(d.commission), currency: d.currency || "USD", bookedAt: d.booked_at, bookedMonth: d.booked_month, projectMonth: d.project_month, stage: st, source: d.source, createdAt: d.created_at, mine };
  });
}
/** The first month signing dates were kept ("2026-12"). From then on a deal only counts once its contract is signed. */
export const signedFrom = (me: CrmUser): string => { const v = String(me.settings.signed_from || ""); return /^\d{4}-\d{2}/.test(v) ? v.slice(0, 7) : "2026-12"; };
type Bookable = { bookedMonth?: string | null; bookedAt?: string | null; booked_month?: string | null; booked_at?: string | null };
/**
 * The month a deal counts in. From `signedFrom` on, that's the month its contract was signed. Signing dates weren't
 * kept before then, so earlier months stay as the team filed them in the Brand Deal Tracker.
 */
export const bookedMonthOf = (d: Bookable, me: CrmUser): string | null => {
  const from = signedFrom(me);
  const at = d.bookedAt ?? d.booked_at; const signed = at ? localDate(new Date(at), me.tz).slice(0, 7) : null;
  const filed = (d.bookedMonth ?? d.booked_month)?.slice(0, 7) || null;
  if (signed && signed >= from) return signed;
  if (filed && filed < from) return filed;
  return filed && signed ? signed : null;      // filed since then, but signed just before it
};
/** Booked in the trackers or on the board, but there's no signing date, so it isn't counted anywhere yet. */
export function awaitingContract(b: Pick<BookedLine, "bookedAt" | "bookedMonth" | "projectMonth" | "stage" | "source" | "createdAt">, me: CrmUser): boolean {
  if (b.bookedAt || b.stage === "lost" || b.stage === "negotiating") return false;
  const from = signedFrom(me);
  if (b.bookedMonth) return b.bookedMonth.slice(0, 7) >= from;                       // filed in the Brand Deal Tracker since then
  if ((b.source === "inbox" || b.source === "manual") && localDate(new Date(b.createdAt), me.tz).slice(0, 7) >= from) return true;      // added here since then
  return (b.stage === "booked" || b.stage === "production") && (b.projectMonth || "").slice(0, 7) >= from;      // a creator's own tracker has it coming up
}
/** Canadian dollars per US dollar: the Bank of Canada's daily rate as the worker last fetched it. */
export const usdCad = (me: CrmUser): { rate: number; day: string | null } => { const r = Number(me.settings.usdcad?.rate); return r > 1 && r < 2 ? { rate: r, day: me.settings.usdcad?.day || null } : { rate: 1.4, day: null }; };
/** A list of amounts as one figure in each currency, converting the other one across. */
export function inBoth(list: { amount: number | null; currency: string }[], rate: number): { usd: number; cad: number } {
  const usd = list.filter((x) => x.currency !== "CAD").reduce((t, x) => t + (x.amount || 0), 0), cad = list.filter((x) => x.currency === "CAD").reduce((t, x) => t + (x.amount || 0), 0);
  return { usd: Math.round(usd + cad / rate), cad: Math.round(cad + usd * rate) };
}
/** "$46,100" or "$46,100 + CA$3,000": currencies are never added together. */
export function sums(list: { amount: number | null; currency: string }[]): string {
  const usd = list.filter((x) => x.currency !== "CAD").reduce((s, x) => s + (x.amount || 0), 0), cad = list.filter((x) => x.currency === "CAD").reduce((s, x) => s + (x.amount || 0), 0);
  return [usd || !cad ? money(usd) : null, cad ? money(cad, "CAD") : null].filter(Boolean).join(" + ");
}

export type ThreadView = { id: string; subject: string; brand: string | null; counterpart: string | null; messages: number; lastIn: string | null; lastOut: string | null; url: string | null; ownerName: string | null; projectId: string | null };
export async function loadThreads(me: CrmUser, creatorId: string, people: Person[]): Promise<ThreadView[]> {
  const { data } = await supabaseAdmin().from("crm_threads").select("thread_id,subject,brand,counterpart,messages,last_inbound_at,last_outbound_at,owner_id,project_id,updated_at").eq("org_id", me.orgId).eq("roster_creator_id", creatorId).order("updated_at", { ascending: false }).limit(12);
  const person = new Map(people.map((p) => [p.id, p.first]));
  return (data || []).map((t) => ({ id: t.thread_id, subject: t.subject || "", brand: t.brand, counterpart: t.counterpart, messages: t.messages, lastIn: t.last_inbound_at, lastOut: t.last_outbound_at, ownerName: t.owner_id ? person.get(t.owner_id) || null : null, projectId: t.project_id, url: me.mailbox ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(me.mailbox)}#all/${t.thread_id}` : null }));
}
