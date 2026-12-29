// Saved emails, checked before anyone sends them. Reads the Gmail drafts and scheduled sends (read-only) of the house mailbox
// and of teammates who asked for it, notes what's wrong with each one (a creator who has left, blanks in the template, an
// address that bounced, a conversation that has moved on) and keeps the notes current. The text of a draft is read once per
// edit and never stored.
// Also learns dead addresses: bounces, and automatic replies from people who have left their company.
import { draftFlags, findCreators, subjectBrand, unquote, emailsIn, normEmail, domainOf, cleanSubject, type DraftFlag, type PlayThread, type Term } from "@creatorlens/engine";
import { googleToken, gmailDrafts, gmailList, gmailMessage, header, bodyText, GmailError } from "./google";
import { type Ctx, log, saveSettings } from "./store";
import { loadTerms, loadThreadRows } from "./plays";

const PER_PASS = 220;
/** Whose mailbox may be read here: the house mailbox, and each teammate who has switched it on for themselves. */
const readers = (ctx: Ctx) => { const on = new Set<string>([ctx.mailboxUserId, ...((ctx.settings.drafts_for as string[]) || [])]); return ctx.team.filter((t) => on.has(t.id)); };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const first = (n: string) => n.split(/\s+/)[0];
const teamDomains = (ctx: Ctx) => [...new Set(ctx.team.map((t) => domainOf(t.email)).filter((d) => d && !/^(gmail|googlemail|yahoo|outlook|hotmail|icloud)\./.test(d)))];
/** People whose name shouldn't be in a new email: everyone on the roster who isn't active, plus any older ones kept in the settings. */
const formers = (ctx: Ctx) => [...ctx.roster.filter((r) => r.crm_status !== "active").map((r) => ({ name: r.name, handle: r.handle || null })), ...((ctx.settings.formers as { name: string; handle: string | null }[]) || [])];

type Row = { user_id: string; draft_id: string; message_id: string; thread_id: string | null; to_emails: string[]; subject: string | null; brand: string | null; roster_creator_id: string | null; written_at: string; send_at: string | null; in_text: DraftFlag[]; flags: DraftFlag[]; hidden: boolean };

/** Bring the notes on those drafts up to date. Returns how many are still to be read (a big drafts folder takes a few passes the first time). */
export async function syncDrafts(ctx: Ctx): Promise<number> {
  const now = new Date().toISOString(); const names = ctx.team.map((t) => first(t.name || t.email.split("@")[0])); let left = 0, read = 0;
  for (const who of readers(ctx)) {
    const g = await googleToken(ctx.sb, who.id); if (!g || !/gmail\.(readonly|modify)|mail\.google\.com/.test(g.scopes)) continue;
    try {
      const list = await gmailDrafts(g.token); if (!list) continue;
      const planned = new Map((await gmailList(g.token, "in:scheduled", 60)).map((m) => [m.id, m]));
      const { data: had, error } = await ctx.sb.from("crm_drafts").select("draft_id,message_id,send_at").eq("user_id", who.id).limit(3000); if (error) throw new Error(error.message);
      const have = new Map((had || []).map((r) => [r.draft_id, r]));
      const all = [...list.map((d) => ({ ...d, planned: planned.has(d.messageId) })), ...[...planned.values()].filter((m) => !list.some((d) => d.messageId === m.id)).map((m) => ({ id: `s:${m.id}`, messageId: m.id, threadId: m.threadId, planned: true }))];
      const stale = all.filter((d) => have.get(d.id)?.message_id !== d.messageId || !!have.get(d.id)?.send_at !== d.planned).sort((a, b) => Number(b.planned) - Number(a.planned));
      left += Math.max(0, stale.length - PER_PASS); const rows: Record<string, unknown>[] = [];
      for (const d of stale.slice(0, PER_PASS)) {
        const m = await gmailMessage(g.token, d.messageId); await pause(80); if (!m) continue;
        const subject = cleanSubject(header(m, "subject")).slice(0, 200), body = unquote(bodyText(m.payload) || "").fresh, to = [...new Set(emailsIn(header(m, "to")))], at = new Date(Number(m.internalDate || Date.now())).toISOString();
        const hit = findCreators({ subject, body, addresses: [] }, ctx.roster, names)[0]?.id || null; const brand = subjectBrand(subject, ctx.roster);
        const seen = draftFlags({ id: d.id, thread_id: null, to: to.length ? to : ["x@x.test"], subject, body, written_at: now, send_at: null, roster_creator_id: null, brand: null }, { today: ctx.today, formers: formers(ctx), threads: [], addresses: [], twins: 1, teamDomains: teamDomains(ctx), terms: [] }).filter((f) => ["left_creator", "blanks"].includes(f.code));
        rows.push({ user_id: who.id, draft_id: d.id, org_id: ctx.orgId, message_id: d.messageId, thread_id: d.threadId, to_emails: to, subject, brand, roster_creator_id: hit, written_at: d.planned ? now : at, send_at: d.planned ? at : null, in_text: seen, flags: seen, hidden: false, updated_at: now }); read++;
      }
      for (let i = 0; i < rows.length; i += 100) { const { error: e } = await ctx.sb.from("crm_drafts").upsert(rows.slice(i, i + 100), { onConflict: "user_id,draft_id" }); if (e) log("drafts save failed", e.message); }
      const there = new Set(all.map((d) => d.id)); const gone = (had || []).filter((r) => !there.has(r.draft_id)).map((r) => r.draft_id);
      for (let i = 0; i < gone.length; i += 100) await ctx.sb.from("crm_drafts").delete().eq("user_id", who.id).in("draft_id", gone.slice(i, i + 100));
    } catch (e) { if (e instanceof GmailError) log("drafts", first(who.name || who.email), e.message); else throw e; }
  }
  const off = ctx.team.filter((t) => !readers(ctx).some((r) => r.id === t.id)).map((t) => t.id);
  if (off.length) await ctx.sb.from("crm_drafts").delete().eq("org_id", ctx.orgId).in("user_id", off);
  await refreshFlags(ctx);
  if (read) log("drafts", JSON.stringify({ read, left }));
  return left;
}

/** The notes that depend on everything else: who has written since, which addresses died, what an agreement now closes, how many drafts one person has waiting. */
async function refreshFlags(ctx: Ctx) {
  const [{ data }, { data: addresses }, terms, threads]: [{ data: any[] | null }, { data: any[] | null }, Term[], PlayThread[]] = await Promise.all([
    ctx.sb.from("crm_drafts").select("user_id,draft_id,message_id,thread_id,to_emails,subject,brand,roster_creator_id,written_at,send_at,in_text,flags,hidden").eq("org_id", ctx.orgId).limit(5000),
    ctx.sb.from("crm_addresses").select("email,state,note,seen_at").eq("org_id", ctx.orgId).limit(5000), loadTerms(ctx), loadThreadRows(ctx),
  ]);
  const rows = (data || []) as Row[]; const to = (r: Row) => normEmail(r.to_emails[0] || "");
  const n = new Map<string, number>(); for (const r of rows) if (to(r) && !r.send_at) n.set(to(r), (n.get(to(r)) || 0) + 1);
  const domains = teamDomains(ctx);
  for (const r of rows) {
    const live = draftFlags({ id: r.draft_id, thread_id: r.thread_id, to: r.to_emails, subject: r.subject || "", body: "", written_at: new Date(r.written_at).toISOString(), send_at: r.send_at, roster_creator_id: r.roster_creator_id, brand: r.brand },
      { today: ctx.today, formers: formers(ctx), threads, addresses: addresses || [], twins: n.get(to(r)) || 1, teamDomains: domains, terms, creatorName: r.roster_creator_id ? ctx.rosterById.get(r.roster_creator_id)?.name : null });
    // a note about age only means something when nothing else is wrong
    const flags = [...r.in_text, ...live.filter((f) => !r.in_text.some((x) => x.code === f.code) && !(f.code === "old" && r.in_text.length))];
    if (JSON.stringify(flags) !== JSON.stringify(r.flags)) await ctx.sb.from("crm_drafts").update({ flags, updated_at: new Date().toISOString() }).eq("user_id", r.user_id).eq("draft_id", r.draft_id);
  }
}

const NO_SUCH = /address not found|does ?n.t exist|does not exist|couldn.t be found|could not be found|user unknown|no such (user|recipient|address)|unknown (user|recipient)|recipient (address )?rejected|invalid recipient|mailbox (unavailable|not found|disabled)|account .{0,30}(disabled|inactive)|5\.1\.(1|10)|5\.2\.1|unable to receive/i;
const MOVED_ON = /no longer (with|at|work(s|ing)?( (at|for|with))?|employed|part of)\b|\b(has|have|i.ve) left (the )?(company|team|organi[sz]ation|business)\b|\b(my )?last day (with|at|was)\b|email (address|account)? ?is no longer (monitored|active|in use)/i;
/** Dead addresses, from the last few days of bounces and automatic replies in the same mailboxes. */
export async function syncAddresses(ctx: Ctx): Promise<number> {
  const from = Number(ctx.settings.addresses_from) || Date.now() - 120 * 864e5; const started = Date.now(); const found = new Map<string, Record<string, unknown>>();
  for (const who of readers(ctx)) {
    const g = await googleToken(ctx.sb, who.id); if (!g || !/gmail\.(readonly|modify)|mail\.google\.com/.test(g.scopes)) continue;
    const url = (t: string) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(who.email)}#all/${t}`; const after = `after:${Math.floor(from / 1000) - 3600}`;
    try {
      for (const ref of await gmailList(g.token, `${after} in:anywhere from:(mailer-daemon OR postmaster)`, 500)) {
        const m = await gmailMessage(g.token, ref.id); await pause(60); if (!m) continue;
        const text = `${header(m, "subject")}\n${bodyText(m.payload) || m.snippet || ""}`; if (/\(delay\)|delivery incomplete|temporar|will retry/i.test(text.slice(0, 600)) || !NO_SUCH.test(text)) continue;
        const own = new Set(ctx.team.map((t) => normEmail(t.email)));
        for (const e of [...emailsIn(header(m, "x-failed-recipients")), ...(emailsIn(header(m, "x-failed-recipients")).length ? [] : emailsIn(text).slice(0, 3))]) if (!own.has(normEmail(e)) && !/mailer-daemon|postmaster|googlemail\.com$/.test(e)) found.set(e, { org_id: ctx.orgId, email: e, state: "bounced", note: null, source_url: url(ref.threadId), seen_at: new Date(Number(m.internalDate)).toISOString() });
      }
      for (const ref of await gmailList(g.token, `${after} -from:me {"no longer with" "no longer at" "no longer works" "no longer working" "no longer employed" "no longer part of" "has left the company" "left the company" "last day" "no longer monitored" "no longer active"} {subject:"automatic reply" subject:"auto" subject:"out of office" subject:"no longer" subject:"autoreply" subject:"ooo"}`, 200)) {
        const m = await gmailMessage(g.token, ref.id); await pause(60); if (!m) continue;
        const fresh = unquote(bodyText(m.payload) || "").fresh, e = emailsIn(header(m, "from"))[0]; const auto = /auto-(replied|generated)/i.test(header(m, "auto-submitted")) || /^(automatic reply|auto|out of (the )?office|ooo)/i.test(header(m, "subject")) || !!header(m, "x-autoreply");
        if (!e || !auto || !MOVED_ON.test(fresh) || teamDomains(ctx).includes(domainOf(e))) continue;
        const next = emailsIn(fresh).find((x) => normEmail(x) !== normEmail(e) && !/^(unsubscribe|privacy)/.test(x));
        found.set(e, { org_id: ctx.orgId, email: e, state: "left", note: `They've left the company${next ? `. Their auto-reply points to ${next}` : ""}`, source_url: url(ref.threadId), seen_at: new Date(Number(m.internalDate)).toISOString() });
      }
    } catch (e) { if (e instanceof GmailError) { log("addresses", first(who.name || who.email), e.message); return 0; } throw e; }
  }
  const rows = [...found.values()];
  for (let i = 0; i < rows.length; i += 200) { const { error } = await ctx.sb.from("crm_addresses").upsert(rows.slice(i, i + 200), { onConflict: "org_id,email" }); if (error) { log("addresses save failed", error.message); return 0; } }
  await saveSettings(ctx, { addresses_from: started });
  if (rows.length) log("addresses", rows.length);
  return rows.length;
}
