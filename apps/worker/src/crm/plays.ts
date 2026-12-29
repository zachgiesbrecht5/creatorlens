// The revenue queue, refreshed from what's already on the books: agreements, deals, conversations, the outreach log and
// the sponsorship index. No model is involved, so it keeps working whatever the AI budget is doing.
// Each pass works out the moves worth making (the rules are in the engine), opens the new ones, moves the ones the inbox
// has moved, closes the ones that no longer apply, and marks a win when the contract is signed. It writes nothing to anyone.
import {
  shortName, replyPlays, termPlays, comebackPlays, expandPlays, acquirePlays, growPlays, wonBy, playFlow, inboxTwins, bookChecks, clashChecks, trackerCreators, askIn, logContact,
  dealStage, offBooks, brandCore, addWorkdays, brandSimilarity, crmKey, normEmail, emailsIn, addDays, daysBetween, localDate, money, STAGE_LABEL,
  type PlaySpec, type PlayDeal, type PlayThread, type PlayCreator, type Term, type TrackerLite, type Spender, type LaneFit, type Rebook, type Season, type TwinDeal,
} from "@creatorlens/engine";
import { googleToken, gmailThread, gmailMessage, header, bodyText, GmailError } from "./google";
import { type Ctx, type Deal, log, logEvent, patchDeal } from "./store";

export type PlayRow = {
  id: string; kind: string; origin: string; dedupe_key: string; owner_id: string | null; roster_creator_id: string | null; project_id: string | null; thread_id: string | null; brand: string; title: string; why: string | null;
  due_on: string | null; amount: number | null; currency: string; amount_basis: string; contact_name: string | null; contact_email: string | null; facts: unknown[]; gaps: unknown[]; status: string; status_at: string; follow_ups: number;
  snoozed_until: string | null; won_project_id: string | null; created_at: string;
};
const PLAY_COLS = "id,kind,origin,dedupe_key,owner_id,roster_creator_id,project_id,thread_id,brand,title,why,due_on,amount,currency,amount_basis,contact_name,contact_email,facts,gaps,status,status_at,follow_ups,snoozed_until,won_project_id,created_at";

async function pages<T>(q: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>, cap = 20000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < cap; from += 1000) { const { data, error } = await q(from, from + 999); if (error) throw new Error(error.message); out.push(...((data || []) as T[])); if (!data || data.length < 1000) break; }
  return out;
}
export const loadTerms = async (ctx: Ctx): Promise<Term[]> => { const { data, error } = await ctx.sb.from("crm_terms").select("id,roster_creator_id,brand,kind,what,rivals,keywords,starts_on,ends_on,ends_note,basis,source_name,source_url,price,currency,note").eq("org_id", ctx.orgId).limit(1000); if (error) throw new Error("terms read failed: " + error.message); return (data || []).map((t) => ({ ...t, price: t.price == null ? null : Number(t.price) })) as Term[]; };
export async function loadThreadRows(ctx: Ctx): Promise<(PlayThread & { first_at: string | null; ask_at: string | null })[]> {
  const url = await mailLink(ctx);
  const rows = await pages<any>((a, b) => ctx.sb.from("crm_threads").select("thread_id,roster_creator_id,project_id,owner_id,brand,counterpart,subject,messages,last_inbound_at,last_outbound_at,first_at,ask,ask_at").eq("org_id", ctx.orgId).order("thread_id").range(a, b));
  return rows.map((t) => ({ ...t, last_inbound_at: iso(t.last_inbound_at), last_outbound_at: iso(t.last_outbound_at), first_at: iso(t.first_at), url: url(t.thread_id) }));
}
/** A conversation tied to a deal goes by the deal's brand. The name read off the email can be the platform or the agency. */
export function underDealName<T extends { project_id: string | null; brand: string | null }>(threads: T[], deals: Deal[]): T[] {
  const deal = new Map(deals.map((d) => [d.id, d]));
  return threads.map((t) => { const d = t.project_id ? deal.get(t.project_id) : undefined; return d?.brand && brandSimilarity(t.brand || "", d.brand) < 0.7 ? { ...t, brand: brandCore(d.brand) } : t; });
}
/** The same facts read back from the database have their keys in another order. */
const text = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => y != null).sort(([a], [b]) => a.localeCompare(b))) : x));
const iso = (v: unknown) => (v ? new Date(String(v)).toISOString() : null);      // one format, so times compare as text
export async function mailLink(ctx: Ctx): Promise<(threadId: string) => string> {
  const { data } = await ctx.sb.from("profiles").select("email").eq("id", ctx.mailboxUserId).single();
  return (id) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(data?.email || "")}#all/${id}`;
}
export const playDeals = (deals: Deal[]): PlayDeal[] => deals.map((d) => ({ id: d.id, roster_creator_id: d.roster_creator_id, owner_id: d.owner_id, brand: d.brand, stage: dealStage(d), rate: d.brand_rate, currency: d.currency || "USD", booked_at: iso(d.booked_at), booked_month: d.booked_month, project_month: d.project_month, live_at: d.live_at, accepted_at: iso(d.accepted_at), last_activity_at: iso(d.last_activity_at), created_at: iso(d.created_at)!, thread_id: d.thread_id, contact_name: d.contact_name, contact_email: d.contact_email, offBooks: offBooks(d) }));

/**
 * The question in the brand's last email, for conversations read before the inbox reader kept it. Each thread is looked at
 * once per new email of theirs, a few dozen a pass, newest first.
 */
async function readAsks(ctx: Ctx, threads: (PlayThread & { ask_at: string | null })[]): Promise<number> {
  const since = addDays(ctx.today, -21);
  const todo = threads.filter((t) => t.roster_creator_id && t.last_inbound_at && t.last_inbound_at.slice(0, 10) >= since && (t.last_outbound_at || t.project_id) && (!t.last_outbound_at || t.last_outbound_at < t.last_inbound_at) && (!t.ask_at || t.ask_at < t.last_inbound_at))
    .sort((a, b) => b.last_inbound_at!.localeCompare(a.last_inbound_at!)).slice(0, 40);
  if (!todo.length) return 0;
  const g = await googleToken(ctx.sb, ctx.mailboxUserId); if (!g) return 0;
  const ours = new Set([...ctx.team.map((t) => normEmail(t.email)), ...ctx.roster.flatMap((r) => [...(r.emails || []), r.creator_email || ""]).map(normEmail)].filter(Boolean)); let n = 0;
  for (const t of todo) {
    try {
      const th = await gmailThread(g.token, t.thread_id); const msgs = (th?.messages || []).filter((m: any) => !(m.labelIds || []).includes("DRAFT")); const last = msgs[msgs.length - 1];
      const from = last ? emailsIn(header(last, "from"))[0] || "" : ""; const mine = !last || (last.labelIds || []).includes("SENT") || ours.has(normEmail(from));
      const full = mine ? null : await gmailMessage(g.token, last.id);
      t.ask = full ? askIn(bodyText(full.payload) || full.snippet || "") : null; n++;
      await ctx.sb.from("crm_threads").update({ ask: t.ask, ask_at: t.last_inbound_at }).eq("org_id", ctx.orgId).eq("thread_id", t.thread_id);
      await new Promise((r) => setTimeout(r, 120));
    } catch (e) { if (e instanceof GmailError) { log("asks", e.message); break; } throw e; }
  }
  return n;
}

/** What the index knows about the brands on our books: who else like us they pay, whether they come back, and when in the year they buy. */
async function brandFacts(ctx: Ctx, brands: string[]): Promise<{ fits: LaneFit[]; rebooks: Rebook[]; seasons: Season[] }> {
  const byKey = new Map(brands.map((b) => [crmKey(brandCore(b)), brandCore(b)])); const keys = [...byKey.keys()].filter((k) => k.length >= 2);
  const ids = new Map<string, string>();
  for (let i = 0; i < keys.length; i += 150) { const { data } = await ctx.sb.from("brands").select("id,key").in("key", keys.slice(i, i + 150)); for (const b of data || []) if (byKey.has(b.key)) ids.set(b.id, byKey.get(b.key)!); }
  if (!ids.size) return { fits: [], rebooks: [], seasons: [] };
  const list = [...ids.keys()]; const fits: LaneFit[] = [], rebooks: Rebook[] = [], seasons: Season[] = [];
  const { data: hits, error } = await ctx.sb.rpc("crm_spenders", { p_org: ctx.orgId, p_days: 365, p_brands: list }).limit(1000);
  if (error) log("lane fits failed", error.message);
  for (const h of (hits || []) as any[]) fits.push({ brand: ids.get(h.brand_id) || h.brand, roster_creator_id: h.roster_creator_id, n: h.creators, proof: ((h.proof || []) as any[]).slice(0, 3).map((p) => ({ handle: p.handle, url: p.url, at: p.at ? String(p.at).slice(0, 10) : null })) });
  for (let i = 0; i < list.length; i += 150) {
    const { data } = await ctx.sb.from("brand_stats_mv").select("brand_id,creators,rebook_creators,bookings_12m,bookings_next90_last_year").in("brand_id", list.slice(i, i + 150));
    for (const s of data || []) { const brand = ids.get(s.brand_id)!; rebooks.push({ brand, creators: s.creators || 0, rebooked: s.rebook_creators || 0 }); seasons.push({ brand, next90: s.bookings_next90_last_year || 0, year: s.bookings_12m || 0 }); }
  }
  return { fits, rebooks, seasons };
}

/** Brands paying two or more creators like ours lately, with the best contact on file. */
async function loadSpenders(ctx: Ctx): Promise<Spender[]> {
  const { data, error } = await ctx.sb.rpc("crm_spenders", { p_org: ctx.orgId, p_days: 120 }).or("creators.gte.2,bookings.gte.3").order("creators", { ascending: false }).limit(1000);
  if (error) { log("spenders failed", error.message); return []; }
  const rows = (data || []) as any[]; const ids = [...new Set(rows.map((r) => r.brand_id))]; const best = new Map<string, any>();
  const score = (c: any) => (/influencer|creator|partnership/i.test(c.title || "") ? 4 : /social|brand/i.test(c.title || "") ? 2 : 0) + (c.name ? 1 : 0) + (c.verified ? 1 : 0) - (/^(info|hello|support|contact|help|customer)/i.test(c.email) ? 3 : 0);
  for (let i = 0; i < ids.length; i += 150) { const { data: cs } = await ctx.sb.from("contacts").select("brand_id,name,title,email,verified").in("brand_id", ids.slice(i, i + 150)).not("email", "is", null); for (const c of cs || []) if (!best.has(c.brand_id) || score(c) > score(best.get(c.brand_id))) best.set(c.brand_id, c); }
  return rows.map((r) => ({ roster_creator_id: r.roster_creator_id, brand: r.brand, website: r.website, category: r.category, creators: r.creators, bookings: r.bookings, last_at: String(r.last_at), proof: ((r.proof || []) as any[]).map((p) => ({ handle: p.handle, followers: p.followers, url: p.url, at: String(p.at) })), contact: best.has(r.brand_id) ? { name: best.get(r.brand_id).name, title: best.get(r.brand_id).title, email: best.get(r.brand_id).email } : null }));
}

export async function syncPlays(ctx: Ctx, deals: Deal[]): Promise<{ open: number; fresh: number }> {
  const now = new Date().toISOString();
  const [terms, threadRows, trackerRaw, rows, { data: strat }] = await Promise.all([
    loadTerms(ctx), loadThreadRows(ctx),
    pages<TrackerLite>((a, b) => ctx.sb.from("tracker_rows").select("tab,brand_key,domain,date_sent,last_touch,sent_by,creator,contact_email,status,notes").eq("user_id", ctx.ownerId).order("id").range(a, b)),
    pages<PlayRow>((a, b) => ctx.sb.from("crm_plays").select(PLAY_COLS).eq("org_id", ctx.orgId).order("created_at").range(a, b)),
    ctx.sb.from("roster_creators").select("id,crm_strategy").eq("user_id", ctx.ownerId),
  ]);
  const threads = underDealName(threadRows, deals);
  const tracker = trackerRaw.map((r) => ({ ...r, creator_ids: r.tab === "outreach" ? trackerCreators(r.creator, ctx.roster) : [] }));
  const asked = await readAsks(ctx, threads);
  const books = playDeals(deals); const creators: PlayCreator[] = ctx.roster.map((r) => ({ id: r.id, name: r.name, manager_id: r.manager_id, active: r.crm_status === "active" }));
  const avoid = Object.fromEntries((strat || []).map((r) => [r.id, ((r.crm_strategy?.no_brands || []) as string[])]));
  const mailSince = threads.reduce<string | null>((m, t) => (t.first_at && (!m || t.first_at < m) ? t.first_at : m), null)?.slice(0, 10) || null;
  const skipBrands = ((ctx.settings.no_renew as string[]) || []);                     // brands nobody should go back to (closed down, or a bad payer)
  const paidBrands = [...new Set(books.filter((d) => !d.offBooks && d.stage !== "lost").map((d) => d.brand))];
  const [{ fits, rebooks, seasons }, spenders] = await Promise.all([brandFacts(ctx, paidBrands), loadSpenders(ctx)]);

  const live = rows.filter((r) => r.status === "open" || r.status === "waiting"); const open = new Set(live.map((r) => r.dedupe_key)); const base = { creators, deals: books, threads, terms, tracker, ownerFallback: ctx.ownerId, skipBrands, open };
  const team = new Set(ctx.team.map((t) => t.id));
  // A line someone wrote up by hand says it better than the rule does. New outreach also steps aside while anyone here has the brand open.
  const byHand = rows.filter((r) => r.origin !== "auto" && (r.status === "open" || r.status === "waiting" || (r.status !== "cleared" && daysBetween(r.status_at.slice(0, 10), ctx.today) < 60)));
  const skip = (s: Pick<PlaySpec, "kind" | "brand" | "roster_creator_id" | "dedupe_key"> & { project_id?: string | null }) => byHand.some((r) => { if (r.project_id && r.project_id === s.project_id) return true; const same = r.roster_creator_id === s.roster_creator_id; return brandSimilarity(r.brand, s.brand) >= (same ? 0.7 : 0.75) && (same || ["expand", "acquire", "grow"].includes(s.kind) || s.dedupe_key.startsWith("comeback:")); });
  const renew = [...termPlays(base, ctx.today), ...comebackPlays({ ...base, seasons, mailSince, skip }, ctx.today)].filter((s) => !skip(s));
  let specs: PlaySpec[] = [
    ...replyPlays({ ...base, mailbox: { id: ctx.mailboxUserId, name: shortName(ctx.team.find((t) => t.id === ctx.mailboxUserId)?.name) || "the house inbox" } }, ctx.today).filter((s) => !skip(s)), ...renew, ...expandPlays({ ...base, fits, skip }, ctx.today), ...acquirePlays({ ...base, spenders, avoid, skip }, ctx.today),
    // going back to a brand and asking it for a longer agreement is one email
    ...growPlays({ ...base, rebooks, skip: (s) => skip(s) || renew.some((x) => x.roster_creator_id === s.roster_creator_id && brandSimilarity(x.brand, s.brand) >= 0.75) }, ctx.today),
  ].map((s) => (s.owner_id && team.has(s.owner_id) ? s : { ...s, owner_id: ctx.ownerId }));
  // nobody saved on the deal: offer the last address we wrote to there, and say that's what it is
  const { data: gone } = await ctx.sb.from("crm_addresses").select("email").eq("org_id", ctx.orgId).in("state", ["bounced", "left"]).limit(5000); const dead = new Set((gone || []).map((a) => normEmail(a.email)));
  specs = specs.map((s) => {
    if (s.contact_email || !["renew", "expand", "grow"].includes(s.kind)) return s; const c = logContact(tracker, s.brand, dead); if (!c) return s;
    return { ...s, contact_email: c.email, gaps: [...s.gaps.filter((g) => !g.startsWith("Who to write to")), `Whether that address is still right. It's from the outreach log, ${new Date(c.at + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}`] };
  });

  const have = new Map(rows.map((r) => [r.dedupe_key, r])); const want = new Set<string>(); let fresh = 0, moved = 0, closed = 0, won = 0;
  const save = async (id: string, patch: Record<string, unknown>) => { const { error } = await ctx.sb.from("crm_plays").update({ ...patch, updated_at: now }).eq("id", id); if (error) log("play update failed", error.message); };
  for (const s of specs) {
    if (want.has(s.dedupe_key)) continue; want.add(s.dedupe_key);
    const r = have.get(s.dedupe_key);
    if (!r) { const { error } = await ctx.sb.from("crm_plays").insert({ org_id: ctx.orgId, origin: "auto", ...s }); if (error) log("play insert failed", s.dedupe_key, error.message); else fresh++; continue; }
    const again = { title: s.title, why: s.why, amount: s.amount, currency: s.currency, amount_basis: s.amount_basis, facts: s.facts, gaps: s.gaps };
    if (r.status === "open" || r.status === "waiting") {
      // the date was set when it opened and stays put, so a move can come due instead of sliding along with the calendar
      const due = s.due_on < (r.due_on || "9") ? { due_on: s.due_on } : {};
      if (r.origin === "auto" && (r.title !== s.title || r.why !== s.why || Number(r.amount ?? -1) !== Number(s.amount ?? -1) || text(r.facts) !== text(s.facts) || "due_on" in due)) await save(r.id, { ...again, ...due, ...(r.contact_email ? {} : { contact_name: s.contact_name || null, contact_email: s.contact_email || null }) });
    } else if (r.status === "cleared" || daysBetween(r.status_at.slice(0, 10), ctx.today) > 120) { await save(r.id, { ...again, due_on: s.due_on, status: "open", status_at: now, follow_ups: 0, snoozed_until: null, won_project_id: null, closed_by: null }); fresh++; }
  }

  const sentRows = tracker.filter((x) => x.tab === "outreach" && x.date_sent && x.brand_key && x.date_sent > addDays(ctx.today, -180));
  for (const r of live) {
    const creator = r.roster_creator_id ? ctx.rosterById.get(r.roster_creator_id) : null;
    const hit = wonBy({ kind: r.kind as PlaySpec["kind"], dedupe_key: r.dedupe_key, roster_creator_id: r.roster_creator_id, brand: r.brand, project_id: r.project_id, created_at: iso(r.created_at)! }, books);
    if (hit) {
      await save(r.id, { status: "won", status_at: now, won_project_id: hit.id, project_id: r.project_id || hit.id }); won++;
      await logEvent(ctx, { source: "plays", ref: `play:${r.id}:won`, kind: "play", deal: deals.find((d) => d.id === hit.id) || null, brand: r.brand, summary: `Signed after "${r.title}" was on the list`, payload: { play: r.id, amount: hit.rate, currency: hit.currency } });
      continue;
    }
    if (creator && creator.crm_status !== "active" && r.origin === "auto") { await save(r.id, { status: "cleared", status_at: now, note: `${creator.name} has left` }); closed++; continue; }
    const deal = r.project_id ? books.find((d) => d.id === r.project_id) : null;
    if (deal && deal.stage === "lost" && !deal.offBooks && r.kind !== "renew" && r.kind !== "expand") { await save(r.id, { status: "lost", status_at: now }); closed++; continue; }
    // the conversation this line is about: the one it names, or the first one that starts about this creator and brand after it was opened
    let t = r.thread_id ? threads.find((x) => x.thread_id === r.thread_id) : undefined;
    if (!t && r.roster_creator_id) t = threads.filter((x) => x.roster_creator_id === r.roster_creator_id && x.brand && brandSimilarity(x.brand, r.brand) >= 0.75 && [x.last_inbound_at, x.last_outbound_at].some((d) => d && d > iso(r.status_at)!)).sort((a, b) => String(b.last_outbound_at || "").localeCompare(String(a.last_outbound_at || "")))[0];
    // teammates pitch from their own mailboxes and log it on the tracker: that counts as sent too
    const opened = localDate(new Date(r.status_at), ctx.tz);
    const logged = r.status === "open" && !t?.last_outbound_at ? sentRows.find((x) => x.date_sent! > opened && brandSimilarity(x.brand_key, r.brand) >= 0.9 && (!r.roster_creator_id || x.creator_ids!.includes(r.roster_creator_id))) : undefined;
    const flow = playFlow({ status: r.status as "open" | "waiting", status_at: iso(r.status_at)!, follow_ups: r.follow_ups, due_on: r.due_on }, t || (logged ? { last_inbound_at: null, last_outbound_at: logged.date_sent + "T20:00:00.000Z" } : null), ctx.today);
    if (flow && !(r.origin === "auto" && r.dedupe_key.startsWith("reply:"))) {
      const day = new Date(flow.at.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      const before = (r.why || "").replace(/^(No answer since [A-Z][a-z]{2} \d{1,2}\.\s*)+/, "");      // why it mattered in the first place stays on the line
      const why = flow.moved === "sent" ? null : flow.moved === "answered" ? (t?.ask ? `They answered on ${day}: "${t.ask}"` : `They answered on ${day}.`) : `No answer since ${day}. ${before}`.trim();
      const due_on = flow.moved === "sent" ? addWorkdays(flow.at.slice(0, 10), 5) : ctx.today;               // once it's sent, the date is when to follow up
      await save(r.id, { status: flow.status, status_at: flow.moved === "quiet" ? now : flow.at, follow_ups: flow.follow_ups, due_on, ...(why ? { why } : {}), ...(t && !r.thread_id ? { thread_id: t.thread_id } : {}) }); moved++;
      continue;
    }
    if (r.origin === "auto" && r.status === "open" && !want.has(r.dedupe_key)) { await save(r.id, { status: "cleared", status_at: now }); closed++; }
  }
  if (fresh || moved || closed || won || asked) log("plays", JSON.stringify({ rules: specs.length, fresh, moved, closed, won, asked }));
  return { open: live.length + fresh - closed - won, fresh };
}

const bookRow = (d: Deal): TwinDeal => ({ id: d.id, roster_creator_id: d.roster_creator_id, brand: d.brand, stage: dealStage(d), rate: d.brand_rate, currency: d.currency || "USD", thread_id: d.thread_id, accepted_at: iso(d.accepted_at), booked_at: iso(d.booked_at), live_at: d.live_at, invoice_sent_at: d.invoice_sent_at, tracked: !!(d.tracker_ref || d.bookings_ref || d.ledger_ref), fromInbox: d.source === "inbox", created_at: iso(d.created_at)!, offBooks: offBooks(d) });
/** Records that can't both be right, as reminders for whoever owns the deal. */
export async function recordChecks(ctx: Ctx, deals: Deal[]) {
  const [terms, { data: th }] = await Promise.all([loadTerms(ctx), ctx.sb.from("crm_threads").select("thread_id,roster_creator_id,brand").eq("org_id", ctx.orgId).in("thread_id", [...new Set(deals.filter((d) => d.source === "inbox" && d.thread_id && !offBooks(d)).map((d) => d.thread_id!))].slice(0, 300))]);
  const about = new Map((th || []).map((t) => [t.thread_id, { creator: t.roster_creator_id as string | null, brand: t.brand as string | null }]));
  // pitches and open deals an agreement has closed since: the log and the inbox, for the last two months
  const [threads, log60] = await Promise.all([loadThreadRows(ctx), pages<TrackerLite>((a, b) => ctx.sb.from("tracker_rows").select("tab,brand,brand_key,domain,date_sent,sent_by,creator,contact_email,status").eq("user_id", ctx.ownerId).eq("tab", "outreach").gte("date_sent", addDays(ctx.today, -60)).order("id").range(a, b))]);
  const creators = ctx.roster.map((r) => ({ id: r.id, name: r.name, manager_id: r.manager_id, active: r.crm_status === "active" }));
  const clashes = clashChecks({ threads, deals: playDeals(deals), tracker: log60.map((r) => ({ ...r, creator_ids: trackerCreators(r.creator, ctx.roster) })), terms, creators, ownerFallback: ctx.ownerId }, ctx.today);
  return [...clashes, ...bookChecks({ deals: deals.map((d) => ({ ...bookRow(d), owner_id: d.owner_id, thread: d.thread_id ? about.get(d.thread_id) || null : null })), creators, terms, ownerFallback: ctx.ownerId }, ctx.today)];
}

/**
 * The inbox opens a deal from an offer email; days later a tracker lists the same one, and the board shows it twice. With
 * orgs.crm.inbox_twins set to "apply", the sure pairs are folded into the tracker's row, which is the team's record, along with
 * the conversation and the day the creator agreed. Nothing is deleted: the inbox's copy is kept, hidden, as merged. Left at the
 * default it changes nothing, and the pairs show up under "Check these" for a person to merge.
 */
export async function foldInboxTwins(ctx: Ctx, deals: Deal[]): Promise<number> {
  if (ctx.settings.inbox_twins !== "apply") return 0;
  const pairs = inboxTwins(deals.map(bookRow)); if (!pairs.length) return 0;
  const { data: byHand, error } = await ctx.sb.from("crm_events").select("project_id").eq("org_id", ctx.orgId).eq("source", "manual").in("project_id", pairs.map((p) => p.dup));
  if (error) return 0;
  const touched = new Set((byHand || []).map((e) => e.project_id)); let n = 0;
  for (const p of pairs) {
    const dup = deals.find((d) => d.id === p.dup), keep = deals.find((d) => d.id === p.keep); if (!dup || !keep || touched.has(dup.id)) continue;
    const move: Record<string, unknown> = {};
    for (const k of ["thread_id", "accepted_at", "deliverables", "usage", "contact_name", "contact_email", "due_at", "go_live_at", "net_terms", "brand_rate"] as const) if ((keep[k] == null || keep[k] === "") && dup[k] != null && dup[k] !== "") move[k] = dup[k];
    if (dup.last_activity_at && (!keep.last_activity_at || dup.last_activity_at > keep.last_activity_at)) move.last_activity_at = dup.last_activity_at;
    if (Object.keys(move).length && !(await patchDeal(ctx, keep, move))) continue;
    if (!(await patchDeal(ctx, dup, { status: "lost", lost_reason: "Merged", visible: false, thread_id: null }))) continue;      // the kept deal has the conversation now
    await Promise.all((["crm_events", "crm_calls", "crm_threads", "crm_plays", "crm_terms"] as const).map((t) => ctx.sb.from(t).update({ project_id: keep.id }).eq("project_id", dup.id))); n++;
    await logEvent(ctx, { source: "system", ref: `merge:${dup.id}`, kind: "edit", deal: keep, summary: `The offer from the inbox${dup.brand_rate ? ` (${money(dup.brand_rate, dup.currency)})` : ""} is this deal`, payload: { merged: { id: dup.id, brand: dup.brand, rate: dup.brand_rate, currency: dup.currency, thread_id: dup.thread_id, accepted_at: dup.accepted_at, source: "inbox" }, why: p.why } });
    log("folded", `"${dup.brand}" [inbox] -> "${keep.brand}" [${STAGE_LABEL[dealStage(keep)]}] by ${p.why}`);
  }
  return n;
}
