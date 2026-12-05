// When was a deal booked? The day its contract was signed. This reads that out of the mailbox two ways:
//   e-signature mail  "Completed: …" (DocuSign, Adobe Sign), "Everyone has signed …" (Dropbox Sign),
//                     "eSigned Document Ready: …" (Google) and the like. NDAs and the agency's own paperwork don't count.
//   contracts by email  the brand attaches the contract, the team sends the PDF back: that reply is the signing.
// Each signed contract is matched to the creator's deal with that brand and stamps booked_at with the signing time.
// Ones it can't place wait on the board for a person. It keeps its own place in the mailbox, separate from the
// main reader, and looking at a thread twice changes nothing.
import { esignSignal, isEsignSender, isDealPaperwork, contractSigned, dealForContract, brandInText, findCreators, subjectBrand, cleanSubject, normEmail, emailsIn, crmKey, offBooks, type ContractMsg } from "@creatorlens/engine";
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

/** The creator a signed document is for: named in it the usual ways, or failing that by a first name that only one creator has. */
function creatorOf(ctx: Ctx, s: Signal): string | null {
  const team = ctx.team.map((t) => first(t.name || t.email));
  const byWord = (text: string) => {
    const low = text.toLowerCase(); const words = new Set(low.split(/[^a-z0-9.]+/).filter(Boolean));
    return ctx.roster.filter((r) => {
      const h = String(r.handle || "").replace(/^@/, "").toLowerCase();
      return (h.length >= 5 && low.includes(h)) || [first(r.name), ...(r.aliases || []).filter((a) => !/\s/.test(a.trim()))].some((n) => n.length >= 4 && words.has(n.toLowerCase()));
    });
  };
  // the document's own name says whose it is more reliably than a thread that may be about two creators
  const inDoc = byWord(s.doc);
  if (inDoc.length === 1) return inDoc[0].id;
  const hit = findCreators({ subject: s.text, body: "", addresses: s.addresses }, ctx.roster, team)[0];
  if (hit) return hit.id;
  const named = byWord(s.text);
  return named.length === 1 ? named[0].id : null;
}

async function place(ctx: Ctx, deals: Deal[], s: Signal, mailbox: string): Promise<"booked" | "waiting" | "known" | "skipped"> {
  const url = `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox)}#all/${s.threadId}`;
  const { data: th } = await ctx.sb.from("crm_threads").select("roster_creator_id,project_id,brand").eq("org_id", ctx.orgId).eq("thread_id", s.threadId).maybeSingle();
  const rosterId = creatorOf(ctx, s) || th?.roster_creator_id || null;
  const who = rosterId ? ctx.rosterById.get(rosterId) : null;
  const mine = who ? deals.filter((d) => d.roster_creator_id === who.id && !offBooks(d)) : [];
  const filed = th?.project_id ? mine.find((d) => d.id === th.project_id) : null;
  const deal = dealForContract(`${s.text} ${th?.brand || ""}`, s.at, mine) || (filed && !filed.booked_at ? filed : null);
  const what = s.how === "esign" ? "everyone has signed" : s.how === "executed" ? "the fully signed copy is in" : "the signed copy went back";
  if (deal) {
    const r = await applyEvent(ctx, deals, { kind: "signed", payload: { brand: deal.brand }, deal, rosterId: who!.id, brand: deal.brand, ownerId: null, source: "gmail", ref: s.ref, summary: `Contract signed (${what}): ${s.doc}`.slice(0, 300), url, at: s.at, create: false, threadId: s.how === "esign" ? null : s.threadId });
    return r === "applied" ? "booked" : "known";
  }
  // signed, but for which deal? A person says, from the board.
  const brand = th?.brand || subjectBrand(s.text, ctx.roster) || null;
  const ok = await logEvent(ctx, { source: "gmail", ref: s.ref, kind: "signed", status: "pending", rosterId: who?.id || null, brand, summary: `Contract signed${who ? ` for ${first(who.name)}` : ""}: ${s.doc}`.slice(0, 300), payload: { brand, doc: s.doc, signed_at: s.at, candidates: mine.filter((d) => !d.booked_at).sort((a, b) => brandInText(b.brand, s.text) - brandInText(a.brand, s.text)).slice(0, 8).map((d) => d.id) }, url, at: s.at });
  return ok ? "waiting" : "known";
}

/**
 * Bookings recorded before "booked" meant "contract signed" were dated by the creator's yes, or by someone moving the
 * deal's stage by hand. Those dates are taken back off, once: the yes is kept as the yes, and a deal that was only
 * ever a yes goes back to negotiating. The contract reader then puts the real dates on.
 */
async function undoOldBookings(ctx: Ctx, deals: Deal[]): Promise<void> {
  if (Number(ctx.settings.booked_rev || 0) >= 1) return;
  const { data: evs, error } = await ctx.sb.from("crm_events").select("project_id,kind,occurred_at").eq("org_id", ctx.orgId).in("kind", ["accepted", "signed"]).eq("status", "applied").limit(5000);
  if (error) { log("booking repair skipped", error.message); return; }
  const yes = new Map<string, string>(); const signed = new Set<string>();
  for (const e of evs || []) { if (!e.project_id) continue; if (e.kind === "signed") signed.add(e.project_id); else if (!yes.has(e.project_id) || e.occurred_at < yes.get(e.project_id)!) yes.set(e.project_id, e.occurred_at); }
  let cleared = 0, back = 0;
  for (const d of deals) {
    const patch: Record<string, unknown> = {};
    if (yes.has(d.id) && !d.accepted_at) patch.accepted_at = yes.get(d.id);
    if (d.booked_at && !signed.has(d.id)) patch.booked_at = null;
    const onlyAYes = d.source === "inbox" && !d.tracker_ref && !d.bookings_ref && !d.ledger_ref && d.status === "confirmed" && yes.has(d.id) && !signed.has(d.id);
    if (onlyAYes) { patch.status = "negotiating"; patch.visible = false; }
    if (!Object.keys(patch).length) continue;
    if (await patchDeal(ctx, d, patch)) { if ("booked_at" in patch) cleared++; if (onlyAYes) back++; }
  }
  // from this month on a deal only counts once its contract is signed; earlier months keep the trackers' own record
  await saveSettings(ctx, { booked_rev: 1, contracts_cursor: null, signed_from: ctx.today.slice(0, 7) });
  log("bookings re-dated", JSON.stringify({ cleared, back_to_negotiating: back }));
}

export async function readContracts(ctx: Ctx, deals: Deal[]): Promise<number> {
  await undoOldBookings(ctx, deals);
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
  } catch (e) { if (e instanceof GmailError) { log("contracts", e.message); return 0; } throw e; }
  const threads = [...new Set(ids.map((x) => x.threadId))].slice(0, MAX_THREADS * 2);
  const signals: Signal[] = [];
  for (const id of threads) {
    try { const t = await gmailThread(g.token, id); if (t) signals.push(...readThread(ctx, t)); }
    catch (e) { if (e instanceof GmailError) { log("contracts", e.message); return 0; } throw e; }      // nothing saved: the same window is read again
    await sleep(120);
  }
  signals.sort((a, b) => a.at.localeCompare(b.at));
  const tally: Record<string, number> = {}; const seen = new Set<string>();
  for (const s of signals) { if (seen.has(s.ref)) continue; seen.add(s.ref); const r = await place(ctx, deals, s, me?.email || ""); tally[r] = (tally[r] || 0) + 1; }
  // caught up: keep a day's overlap so a reply that lands late in a thread is still seen
  await saveSettings(ctx, { contracts_cursor: end >= now ? now - 864e5 : end, contracts_checked_at: new Date().toISOString() });
  if (threads.length || end < now) log("contracts", JSON.stringify({ window: [new Date(cursor).toISOString().slice(0, 10), new Date(end).toISOString().slice(0, 10)], threads: threads.length, signed: signals.length, ...tally }));
  return tally.booked || 0;
}
