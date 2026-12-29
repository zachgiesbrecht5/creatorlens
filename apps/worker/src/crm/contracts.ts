// When was a deal booked? The day its contract was signed. This reads that out of the mailbox two ways:
//   e-signature mail  "Completed: …" (DocuSign, Adobe Sign), "Everyone has signed …" (Dropbox Sign),
//                     "eSigned Document Ready: …" (Google) and the like. NDAs and the agency's own paperwork don't count.
//   contracts by email  the brand attaches the contract, the team sends the PDF back: that reply is the signing.
// Each signed contract is matched to the creator's deal with that brand and stamps booked_at with the signing time.
// Ones it can't place wait on the board for a person. It keeps its own place in the mailbox, separate from the
// main reader, and looking at a thread twice changes nothing.
import { shortName, esignSignal, isEsignSender, isDealPaperwork, contractSigned, contractCandidates, findCreators, subjectBrand, cleanSubject, normEmail, emailsIn, crmKey, offBooks, dealStage, localDate, stripAccents, type ContractMsg } from "@creatorlens/engine";
import { googleToken, gmailList, gmailThread, header, GmailError } from "./google";
import { type Ctx, type Deal, applyEvent, logEvent, patchDeal, saveSettings, log } from "./store";

const BACK_DAYS = 120;
const WINDOW_MS = 14 * 864e5;
const MAX_THREADS = 70;
const ESIGN_Q = "{from:docusign.net from:docusign.com from:adobesign.com from:echosign.com from:hellosign.com from:dropboxsign.com from:pandadoc.net from:pandadoc.com from:signnow.com from:signwell.com from:esignature-noreply@google.com}";
const FILES_Q = "has:attachment {filename:contract filename:agreement filename:sow filename:addendum filename:amendment}";
const BASE_Q = "-in:chats -in:spam -in:trash -in:draft";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const first = (n: string) => n.split(/\s+/)[0];

function filesOf(payload: any, out: string[] = []): string[] {
  if (!payload) return out;
  if (payload.filename) out.push(String(payload.filename));
  for (const p of payload.parts || []) filesOf(p, out);
  return out;
}
type Signal = { threadId: string; at: string; doc: string; how: "esign" | "returned" | "executed"; text: string; addresses: string[]; ref: string };

/** What, if anything, a thread says about a contract being signed. */
function readThread(ctx: Ctx, t: any): Signal[] {
  const msgs: any[] = (t?.messages || []).slice().sort((a: any, b: any) => Number(a.internalDate) - Number(b.internalDate));
  if (!msgs.length) return [];
  const mine = new Set(ctx.roster.flatMap((r) => [...(r.emails || []), r.creator_email || ""]).map(normEmail).filter(Boolean));
  const team = (e: string) => ctx.teamByEmail.has(normEmail(e));
  const out: Signal[] = []; const cms: ContractMsg[] = []; const everyone = new Set<string>(); let subject = ""; let outside = false;
  for (const m of msgs) {
    const from = emailsIn(header(m, "from"))[0] || ""; const to = emailsIn(header(m, "to") + " " + header(m, "cc"));
    const at = new Date(Number(m.internalDate || Date.now())).toISOString(); const subj = header(m, "subject");
    subject = subject || subj;
    if (isEsignSender(from)) {
      const sig = esignSignal(subj);
      if (sig.done && sig.doc && isDealPaperwork(sig.doc)) out.push({ threadId: t.id, at, doc: sig.doc, how: "esign", text: sig.doc, addresses: to, ref: `contract:${crmKey(sig.doc).slice(0, 80)}:${at.slice(0, 10)}` });
      continue;
    }
    for (const e of [from, ...to]) { everyone.add(e); if (e && !team(e) && !mine.has(normEmail(e)) && !/rootforgroup\.com$/i.test(e)) outside = true; }
    const ours = (m.labelIds || []).includes("SENT") || team(from) || mine.has(normEmail(from));
    cms.push({ at, ours, files: filesOf(m.payload), text: String(m.snippet || "") });
  }
  // a contract going between the team and its own creator isn't back with the brand yet
  const hit = outside ? contractSigned(cms) : null;
  if (hit) out.push({ threadId: t.id, at: hit.at, doc: hit.file.replace(/\.(pdf|docx?)(\s*\(\d+\))?$/i, "").replace(/\.docx?$/i, "").trim(), how: hit.how, text: `${cleanSubject(subject)} ${hit.file}`, addresses: [...everyone], ref: `contract:${t.id}` });
  return out;
}

/**
 * The creator a signed document is for. Evidence, strongest first: their handle or full name in the document's own
 * name, their first name or surname there, the same in the thread's subject, their address on the email. When two
 * creators share the name ("Jimmy"), it's the one who has a deal with the brand. When nobody is named at all, it's
 * the creator if only one of them has a deal this contract could be for.
 */
export function creatorOf(ctx: Ctx, s: Signal, text: string, deals: Deal[]): string | null {
  const teamNames = ctx.team.map((t) => first(t.name || t.email)); const teamKeys = new Set(teamNames.map((n) => crmKey(n)));
  const weight = new Map<string, number>();
  const bump = (id: string, w: number) => weight.set(id, Math.max(weight.get(id) || 0, w));
  const words = (t: string) => stripAccents(t).toLowerCase().split(/[^a-z0-9.]+/).map((w) => w.replace(/^\.+|\.+$/g, "")).filter(Boolean);
  const surnames = new Map<string, string[]>();
  for (const r of ctx.roster) for (const tok of words(r.name).slice(1)) if (tok.length >= 5) surnames.set(tok, [...(surnames.get(tok) || []), r.id]);
  // a creator's single-word names, minus any that is also a teammate's first name (a contract often names who signed it)
  const single = (r: Ctx["roster"][number]) => [first(r.name), ...(r.aliases || []).filter((a) => !/\s/.test(a.trim()))].map((n) => stripAccents(n).toLowerCase()).filter((n) => n.length >= 4 && !teamKeys.has(crmKey(n)));
  const byWord = (t: string, w: number) => {
    const low = stripAccents(t).toLowerCase(); const set = new Set(words(t));
    // a name the sender's system cut short: "… dba Rootfor Group OBO Ainsle..."
    const cut = /(\.{3}|…)\s*$/.test(t.trim()) ? words(t.trim().replace(/(\.{3}|…)\s*$/, "")).pop() || "" : "";
    for (const r of ctx.roster) {
      const h = String(r.handle || "").replace(/^@/, "").toLowerCase();
      if (h.length >= 5 && low.includes(h)) bump(r.id, w + 1);
      const names = single(r);
      if (names.some((n) => set.has(n))) bump(r.id, w);
      else if (cut.length >= 5 && names.some((n) => n.length > cut.length && n.startsWith(cut))) bump(r.id, w - 1);
    }
    for (const [tok, ids] of surnames) if (ids.length === 1 && set.has(tok)) bump(ids[0], w);
  };
  for (const h of findCreators({ subject: s.doc, body: "", addresses: [] }, ctx.roster, teamNames)) bump(h.id, 6);
  byWord(s.doc, 4);
  for (const h of findCreators({ subject: s.text, body: "", addresses: s.addresses }, ctx.roster, teamNames)) bump(h.id, h.strength === "address" ? 3 : 5);
  byWord(s.text, 2);
  const fits = (id: string) => { const c = contractCandidates(text, s.at, deals.filter((d) => d.roster_creator_id === id)); return !!c.same || c.open.length > 0; };
  if (weight.size) {
    const top = Math.max(...weight.values()); const best = [...weight].filter(([, w]) => w === top).map(([id]) => id);
    if (best.length === 1) return best[0];
    const withDeal = best.filter(fits);
    return withDeal.length === 1 ? withDeal[0] : null;
  }
  // Nobody named. A contract that names one of the team instead is theirs to place, not ours to guess.
  const low = stripAccents(text).toLowerCase();
  if (ctx.team.some((t) => { const n = stripAccents(String(t.name || "")).toLowerCase().trim(); return n.includes(" ") && low.includes(n); })) return null;
  const only = ctx.roster.map((r) => r.id).filter(fits);
  return only.length === 1 ? only[0] : null;
}

async function place(ctx: Ctx, deals: Deal[], s: Signal, mailbox: string): Promise<"booked" | "waiting" | "known" | "skipped"> {
  const url = `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox)}#all/${s.threadId}`;
  const { data: th } = await ctx.sb.from("crm_threads").select("roster_creator_id,project_id,brand").eq("org_id", ctx.orgId).eq("thread_id", s.threadId).maybeSingle();
  const text = `${s.text} ${th?.brand || ""}`;
  const rosterId = creatorOf(ctx, s, text, deals) || th?.roster_creator_id || null;
  const who = rosterId ? ctx.rosterById.get(rosterId) : null;
  const mine = who ? deals.filter((d) => d.roster_creator_id === who.id && !offBooks(d)) : [];
  const c = contractCandidates(text, s.at, mine);
  // no brand to go on, but the thread it came back in is already filed under one of their deals
  const filed = th?.project_id ? mine.find((d) => d.id === th.project_id) : null;
  const deal = c.pick || (!c.open.length && filed ? contractCandidates(`${text} ${filed.brand}`, s.at, [filed]).pick : null);
  const what = s.how === "esign" ? "everyone has signed" : s.how === "executed" ? "the fully signed copy is in" : "the signed copy went back";
  if (deal) {
    const r = await applyEvent(ctx, deals, { kind: "signed", payload: { brand: deal.brand }, deal, rosterId: who!.id, brand: deal.brand, ownerId: null, source: "gmail", ref: s.ref, summary: `Contract signed (${what}): ${s.doc}`.slice(0, 300), url, at: s.at, create: false, threadId: s.how === "esign" ? null : s.threadId });
    return r === "applied" ? "booked" : "known";
  }
  // Signed, but for which deal? From the month signing dates started to count, a person says, from the board.
  // Older paperwork is left alone: nothing on the leaderboard depends on it, and nobody should have to sort it.
  const from = String(ctx.settings.signed_from || ctx.today.slice(0, 7)).slice(0, 7);
  if (localDate(new Date(s.at), ctx.tz).slice(0, 7) < from) return "skipped";
  const brand = th?.brand || subjectBrand(s.text, ctx.roster) || null;
  const stillOpen = mine.filter((d) => !d.booked_at && ["negotiating", "booked", "production", "live"].includes(dealStage(d)));
  const candidates = [...new Set([...c.open, ...stillOpen])].slice(0, 8).map((d) => d.id);
  const ok = await logEvent(ctx, { source: "gmail", ref: s.ref, kind: "signed", status: "pending", rosterId: who?.id || null, brand, summary: `Contract signed${who ? ` for ${shortName(who.name)}` : ""}: ${s.doc}`.slice(0, 300), payload: { brand, doc: s.doc, signed_at: s.at, candidates }, url, at: s.at });
  return ok ? "waiting" : "known";
}

/**
 * One-time repairs to booking dates, each run once and remembered in `booked_rev`.
 *   1  Bookings recorded before "booked" meant "contract signed" were dated by the creator's yes, or by someone moving
 *      the deal's stage by hand. Those dates come off: the yes is kept as the yes, and a deal that was only ever a yes
 *      goes back to negotiating.
 *   2  The first read of the mailbox picked between look-alike deals and asked a person about paperwork from months
 *      ago. Whatever it did on its own is taken back (anything a person decided stays) and the mailbox is read again
 *      with the stricter rules.
 */
const BOOKED_REV = 2;
async function repairBookings(ctx: Ctx, deals: Deal[]): Promise<void> {
  const rev = Number(ctx.settings.booked_rev || 0);
  if (rev >= BOOKED_REV) return;
  const { data: evs, error } = await ctx.sb.from("crm_events").select("id,project_id,kind,status,source,occurred_at,decided_by").eq("org_id", ctx.orgId).in("kind", ["accepted", "signed"]).limit(5000);
  if (error) { log("booking repair skipped", error.message); return; }
  const tally: Record<string, number> = {};
  const auto = (evs || []).filter((e) => e.kind === "signed" && e.source === "gmail" && !e.decided_by);
  if (rev < 1) {
    const yes = new Map<string, string>(); const signed = new Set<string>();
    for (const e of evs || []) { if (!e.project_id || e.status !== "applied") continue; if (e.kind === "signed") signed.add(e.project_id); else if (!yes.has(e.project_id) || e.occurred_at < yes.get(e.project_id)!) yes.set(e.project_id, e.occurred_at); }
    for (const d of deals) {
      const patch: Record<string, unknown> = {};
      if (yes.has(d.id) && !d.accepted_at) patch.accepted_at = yes.get(d.id);
      if (d.booked_at && !signed.has(d.id)) patch.booked_at = null;
      const onlyAYes = d.source === "inbox" && !d.tracker_ref && !d.bookings_ref && !d.ledger_ref && d.status === "confirmed" && yes.has(d.id) && !signed.has(d.id);
      if (onlyAYes) { patch.status = "negotiating"; patch.visible = false; }
      if (!Object.keys(patch).length) continue;
      if (await patchDeal(ctx, d, patch)) { if ("booked_at" in patch) tally.cleared = (tally.cleared || 0) + 1; if (onlyAYes) tally.back_to_negotiating = (tally.back_to_negotiating || 0) + 1; }
    }
  }
  if (rev >= 1 && auto.length) {
    // a date stays if a person put it there: typed into the deal, or by matching the contract themselves
    const byPerson = new Set((evs || []).filter((e) => e.kind === "signed" && e.status === "applied" && e.project_id && !auto.includes(e)).map((e) => e.project_id as string));
    const dated = new Set(auto.filter((e) => e.status === "applied" && e.project_id).map((e) => e.project_id as string));
    for (const d of deals) if (d.booked_at && dated.has(d.id) && !byPerson.has(d.id) && (await patchDeal(ctx, d, { booked_at: null }))) tally.undated = (tally.undated || 0) + 1;
    const ids = auto.map((e) => e.id);
    for (let i = 0; i < ids.length; i += 100) { const { error: de } = await ctx.sb.from("crm_events").delete().in("id", ids.slice(i, i + 100)); if (de) { log("booking repair stopped", de.message); return; } }
    tally.taken_back = ids.length;
  }
  // from this month on a deal only counts once its contract is signed; earlier months keep the trackers' own record
  await saveSettings(ctx, { booked_rev: BOOKED_REV, contracts_cursor: null, signed_from: ctx.settings.signed_from || ctx.today.slice(0, 7) });
  log("bookings re-dated", JSON.stringify(tally));
}

export async function readContracts(ctx: Ctx, deals: Deal[]): Promise<number> {
  await repairBookings(ctx, deals);
  const g = await googleToken(ctx.sb, ctx.mailboxUserId);
  if (!g || !/gmail\.readonly/.test(g.scopes)) return 0;
  const { data: me } = await ctx.sb.from("profiles").select("email").eq("id", ctx.mailboxUserId).single();
  const now = Date.now();
  const cursor = Number(ctx.settings.contracts_cursor) || now - BACK_DAYS * 864e5;
  let end = Math.min(now, cursor + WINDOW_MS);
  let ids: { id: string; threadId: string }[] = [];
  try {
    for (let i = 0; i < 4; i++) {
      const span = `after:${Math.floor(cursor / 1000) - 2} before:${Math.floor(end / 1000) + 2} ${BASE_Q}`;
      ids = [...(await gmailList(g.token, `${span} ${ESIGN_Q}`, 600)), ...(await gmailList(g.token, `${span} ${FILES_Q}`, 600))];
      if (new Set(ids.map((x) => x.threadId)).size <= MAX_THREADS || end - cursor < 2 * 864e5) break;
      end = cursor + Math.floor((end - cursor) / 2);          // a busy stretch: take it in smaller bites
    }
  } catch (e) { if (e instanceof GmailError) { log("contracts", e.message.replace(/\s+/g, " ").slice(0, 220)); return 0; } throw e; }
  const threads = [...new Set(ids.map((x) => x.threadId))].slice(0, MAX_THREADS * 2);
  const signals: Signal[] = []; let waited = false;
  for (let i = 0; i < threads.length; i++) {
    try { const t = await gmailThread(g.token, threads[i]); if (t) signals.push(...readThread(ctx, t)); }
    catch (e) {
      if (!(e instanceof GmailError)) throw e;
      // Gmail's quota is counted per minute: wait one out, once, and carry on from the same thread
      if (e.limited && !waited) { waited = true; await sleep(65e3); i--; continue; }
      log("contracts", e.message.replace(/\s+/g, " ").slice(0, 220)); return 0;      // nothing saved: the same window is read again next pass
    }
    await sleep(250);
  }
  signals.sort((a, b) => a.at.localeCompare(b.at));
  const tally: Record<string, number> = {}; const seen = new Set<string>();
  for (const s of signals) { if (seen.has(s.ref)) continue; seen.add(s.ref); const r = await place(ctx, deals, s, me?.email || ""); tally[r] = (tally[r] || 0) + 1; }
  // caught up: keep a day's overlap so a reply that lands late in a thread is still seen
  await saveSettings(ctx, { contracts_cursor: end >= now ? now - 864e5 : end, contracts_checked_at: new Date().toISOString() });
  if (threads.length || end < now) log("contracts", JSON.stringify({ window: [new Date(cursor).toISOString().slice(0, 10), new Date(end).toISOString().slice(0, 10)], threads: threads.length, signed: signals.length, ...tally }));
  return tally.booked || 0;
}
