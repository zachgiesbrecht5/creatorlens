// Nudges. The whole set is recomputed from the deals every pass: new conditions open a nudge for the
// person who owns the deal, conditions that cleared close theirs on their own, and anything someone
// dismissed stays dismissed. New ones are pushed to the person's phone (ntfy) as one short digest,
// in working hours, never more than once every few hours. Pushes carry names, never amounts.
import { computeNudges, dealStage, brandSimilarity, tzParts, type NudgeDeal } from "@creatorlens/engine";
import { type Ctx, type Deal, saveSettings, log } from "./store";
import { recordChecks, loadThreadRows, underDealName } from "./plays";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || "https://sponsorprint.com";
const PUSH_GAP_MS = 3 * 3600e3;

export async function syncNudges(ctx: Ctx, deals: Deal[]): Promise<{ open: number; fresh: number }> {
  const { count: pending } = await ctx.sb.from("crm_events").select("id", { count: "exact", head: true }).eq("org_id", ctx.orgId).eq("status", "pending");
  const teamIds = new Set(ctx.team.map((t) => t.id));
  // a talk is only as quiet as its emails: any conversation about this creator with that brand counts, linked to the deal or not
  const threads = underDealName(await loadThreadRows(ctx), deals);
  const lastSeen = (d: Deal) => threads.filter((t) => t.project_id === d.id || (t.roster_creator_id === d.roster_creator_id && !!t.brand && brandSimilarity(t.brand, d.brand) >= 0.75))
    .flatMap((t) => [t.last_inbound_at, t.last_outbound_at]).concat(d.last_activity_at ? new Date(d.last_activity_at).toISOString() : null).filter(Boolean).sort().pop() || null;
  const specs = computeNudges({
    deals: deals.map((d): NudgeDeal => ({ id: d.id, brand: d.brand, roster_creator_id: d.roster_creator_id, owner_id: d.owner_id, stage: dealStage(d), due_at: d.due_at, go_live_at: d.go_live_at, live_at: d.live_at, live_url: d.live_url, invoice_sent_at: d.invoice_sent_at, net_terms: d.net_terms, payment_due_at: d.payment_due_at, brand_paid_at: d.brand_paid_at, project_month: d.project_month, last_activity_at: dealStage(d) === "negotiating" ? lastSeen(d) : d.last_activity_at, created_at: d.created_at, ledger_status: d.ledger_status, fee: d.fee, accepted_at: d.accepted_at, booked_at: d.booked_at })),
    creators: ctx.roster.map((r) => ({ id: r.id, name: r.name, manager_id: r.manager_id, active: r.crm_status === "active" })),
    pendingApprovals: pending || 0, admins: ctx.team.filter((t) => t.admin).map((t) => t.id), fallbackOwner: ctx.ownerId,
  }, ctx.today).map((s) => (teamIds.has(s.user_id) ? s : { ...s, user_id: ctx.ownerId }));
  // records that contradict each other: quiet lines (never pushed) for whoever owns the deal
  try { for (const k of await recordChecks(ctx, deals)) specs.push({ user_id: k.owner_id && teamIds.has(k.owner_id) ? k.owner_id : ctx.ownerId, kind: "check", dedupe_key: `check:${k.key}`, project_id: k.project_id, roster_creator_id: k.roster_creator_id, title: k.title, detail: k.detail, severity: 1 }); }
  catch (e: any) { log("record checks failed", String(e?.message || e).slice(0, 160)); }

  const { data: rows } = await ctx.sb.from("crm_nudges").select("id,user_id,dedupe_key,status,title,detail,severity,resolved_at").eq("org_id", ctx.orgId).limit(5000);
  const have = new Map((rows || []).map((r) => [`${r.user_id}|${r.dedupe_key}`, r]));
  const want = new Set<string>(); const now = new Date().toISOString(); const seeding = !ctx.settings.nudges_seeded_at;
  let fresh = 0;
  for (const s of specs) {
    const k = `${s.user_id}|${s.dedupe_key}`; if (want.has(k)) continue; want.add(k);
    const r = have.get(k);
    if (!r) { const { error } = await ctx.sb.from("crm_nudges").insert({ org_id: ctx.orgId, ...s, pushed_at: seeding ? now : null }); if (!error) fresh++; continue; }
    if (r.status === "open") { if (r.title !== s.title || r.detail !== s.detail || r.severity !== s.severity) await ctx.sb.from("crm_nudges").update({ title: s.title, detail: s.detail, severity: s.severity, updated_at: now }).eq("id", r.id); continue; }
    // marked done but still true a week later: it comes back. Dismissed never does.
    if (r.status === "done" && r.resolved_at && Date.now() - new Date(r.resolved_at).getTime() > 7 * 864e5) await ctx.sb.from("crm_nudges").update({ status: "open", title: s.title, detail: s.detail, severity: s.severity, resolved_at: null, pushed_at: null, updated_at: now }).eq("id", r.id);
  }
  // "note:" lines were written by a person after reading the paperwork; only a person closes them
  const cleared = (rows || []).filter((r) => r.status === "open" && !want.has(`${r.user_id}|${r.dedupe_key}`) && !r.dedupe_key.startsWith("note:")).map((r) => r.id);
  for (let i = 0; i < cleared.length; i += 200) await ctx.sb.from("crm_nudges").update({ status: "done", resolved_at: now, updated_at: now }).in("id", cleared.slice(i, i + 200));
  if (seeding) await saveSettings(ctx, { nudges_seeded_at: now });
  await push(ctx);
  if (fresh || cleared.length) log("nudges", JSON.stringify({ open: want.size, fresh, cleared: cleared.length }));
  return { open: want.size, fresh };
}

async function push(ctx: Ctx) {
  if (!ctx.settings.push_enabled) return;
  const hour = tzParts(new Date(), ctx.tz).h; const dow = tzParts(new Date(), ctx.tz).dow;
  if (hour < 8 || hour >= 19 || dow === 0 || dow === 6) return;
  const { data: people } = await ctx.sb.from("profiles").select("id,ntfy_topic,crm_push").in("id", ctx.team.map((t) => t.id)).not("ntfy_topic", "is", null).eq("crm_push", true);
  for (const p of people || []) {
    const { data: mine } = await ctx.sb.from("crm_nudges").select("id,title,severity,pushed_at,snoozed_until,kind").eq("org_id", ctx.orgId).eq("user_id", p.id).eq("status", "open").order("severity", { ascending: false }).limit(200);
    const live = (mine || []).filter((n) => !n.snoozed_until || new Date(n.snoozed_until).getTime() < Date.now());
    const lastPush = Math.max(0, ...live.map((n) => (n.pushed_at ? new Date(n.pushed_at).getTime() : 0)));
    const isFirst = !ctx.settings[`pushed_first_${p.id}`];      // the first push is one summary of what's open, not a burst
    const unsent = live.filter((n) => !n.pushed_at && n.severity >= 2);
    if (!isFirst && (!unsent.length || Date.now() - lastPush < PUSH_GAP_MS)) continue;
    const list = isFirst ? live : unsent;
    if (!list.length) continue;
    const title = isFirst ? `Your deals are in Sponsorprint: ${list.length} ${list.length === 1 ? "thing needs" : "things need"} you` : list.length === 1 ? list[0].title : `${list.length} things need you`;
    const message = (isFirst || list.length > 1 ? list.slice(0, 4).map((n) => n.title).join("\n") + (list.length > 4 ? `\n+${list.length - 4} more` : "") : "Open Today to deal with it.");
    try {
      const r = await fetch("https://ntfy.sh/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic: p.ntfy_topic, title, message, priority: list.some((n) => n.severity >= 3) ? 4 : 3, tags: ["receipt"], click: `${APP_URL}/crm/today` }) });
      if (!r.ok) { log("push failed", r.status); continue; }
      const sent = (isFirst ? live.filter((n) => !n.pushed_at) : unsent).map((n) => n.id).slice(0, 300);
      if (sent.length) await ctx.sb.from("crm_nudges").update({ pushed_at: new Date().toISOString() }).in("id", sent);
      if (isFirst) await saveSettings(ctx, { [`pushed_first_${p.id}`]: new Date().toISOString() });
    } catch (e: any) { log("push failed", String(e?.message || e).slice(0, 120)); }
  }
}
