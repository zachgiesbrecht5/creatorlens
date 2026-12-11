// What every CRM job starts from: the house org and its settings, the canonical roster
// (the org owner's rows), the team, and the deal rows. Plus the few writes they share.
import type { SupabaseClient } from "@supabase/supabase-js";
import { eventEffect, normEmail, localDate, type CrmEventKind, type EventPayload, type RosterLite } from "@creatorlens/engine";

export const log = (...a: unknown[]) => console.log(new Date().toISOString(), "[crm]", ...a);

export type Roster = RosterLite & { user_id: string; manager_id: string | null; crm_status: string; platform: string | null; project_sheet_id: string | null; project_sheet_synced_at: string | null };
export type Deal = {
  id: string; roster_creator_id: string; owner_id: string | null; brand: string; title: string | null; deliverables: string | null; status: string;
  due_at: string | null; go_live_at: string | null; fee: number | null; brand_rate: number | null; commission: number | null; currency: string;
  invoice_sent_at: string | null; paid_at: string | null; brand_paid_at: string | null; payment_due_at: string | null; net_terms: number | null;
  booked_at: string | null; accepted_at: string | null; booked_month: string | null; project_month: string | null; live_at: string | null; live_url: string | null;
  usage: string | null; notes: string | null; source: string; source_ref: string | null; tracker_ref: string | null; bookings_ref: string | null;
  ledger_ref: string | null; ledger_status: string | null; snaps: Record<string, Record<string, unknown>>; thread_id: string | null;
  last_activity_at: string | null; created_at: string; visible: boolean; contact_name: string | null; contact_email: string | null; lost_reason: string | null;
};
export const DEAL_COLS = "id,roster_creator_id,owner_id,brand,title,deliverables,status,due_at,go_live_at,fee,brand_rate,commission,currency,invoice_sent_at,paid_at,brand_paid_at,payment_due_at,net_terms,booked_at,accepted_at,booked_month,project_month,live_at,live_url,usage,notes,source,source_ref,tracker_ref,bookings_ref,ledger_ref,ledger_status,snaps,thread_id,last_activity_at,created_at,visible,contact_name,contact_email,lost_reason";

export type Ctx = {
  sb: SupabaseClient; orgId: string; ownerId: string; settings: Record<string, any>; roster: Roster[]; rosterById: Map<string, Roster>;
  team: { id: string; email: string; name: string | null; admin: boolean }[]; teamByEmail: Map<string, string>;
  mailboxUserId: string; commissionRate: number; tz: string; today: string;
};

/** The house org, if the CRM is set up for it. */
export async function loadCtx(sb: SupabaseClient): Promise<Ctx | null> {
  const { data: org } = await sb.from("orgs").select("id,owner_id,crm").eq("is_house", true).limit(1).maybeSingle();
  if (!org?.owner_id || !org.crm || !Object.keys(org.crm).length) return null;
  const [{ data: roster }, { data: team }] = await Promise.all([
    sb.from("roster_creators").select("id,user_id,name,handle,platform,aliases,emails,creator_email,manager_id,crm_status,project_sheet_id,project_sheet_synced_at").eq("user_id", org.owner_id).order("name"),
    sb.from("profiles").select("id,email,full_name,plan,role").eq("org_id", org.id),
  ]);
  const managers = (team || []).filter((p) => p.role !== "creator");
  const tz = org.crm.tz || "America/Vancouver";
  return {
    sb, orgId: org.id, ownerId: org.owner_id, settings: org.crm, roster: (roster || []) as Roster[], rosterById: new Map((roster || []).map((r) => [r.id, r as Roster])),
    team: managers.map((p) => ({ id: p.id, email: p.email, name: p.full_name, admin: p.plan === "admin" })), teamByEmail: new Map(managers.map((p) => [normEmail(p.email), p.id])),
    mailboxUserId: org.crm.mailbox_user_id || org.owner_id, commissionRate: Number(org.crm.commission_rate ?? 0.2), tz, today: localDate(new Date(), tz),
  };
}

export async function loadDeals(ctx: Ctx): Promise<Deal[]> {
  const out: Deal[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await ctx.sb.from("projects").select(DEAL_COLS).eq("org_id", ctx.orgId).order("created_at").range(from, from + 999);
    if (error) throw new Error("deals read failed: " + error.message);
    out.push(...((data || []) as unknown as Deal[]));
    if (!data || data.length < 1000) break;
  }
  for (const d of out) { d.fee = num(d.fee); d.brand_rate = num(d.brand_rate); d.commission = num(d.commission); d.snaps = d.snaps || {}; }
  return out;
}
const num = (v: unknown) => (v == null ? null : Number(v));

/**
 * Merge keys into orgs.crm. One statement in the database, so the app's own writes (goals, name matches,
 * the push switch) and the worker's (cursors, notes, the lease) can't overwrite each other.
 * Falls back to read-then-write if the merge function isn't there yet.
 */
export async function saveSettings(ctx: Ctx, patch: Record<string, unknown>) {
  const { data: merged, error } = await ctx.sb.rpc("crm_settings_merge", { p_org: ctx.orgId, p_patch: patch });
  if (!error && merged && typeof merged === "object") { ctx.settings = merged as Record<string, any>; return; }
  const { data } = await ctx.sb.from("orgs").select("crm").eq("id", ctx.orgId).single();
  const next = { ...(data?.crm || {}), ...patch };
  await ctx.sb.from("orgs").update({ crm: next }).eq("id", ctx.orgId);
  ctx.settings = next;
}

export async function patchDeal(ctx: Ctx, deal: Deal, patch: Record<string, unknown>): Promise<boolean> {
  if (!Object.keys(patch).length) return true;
  const { error } = await ctx.sb.from("projects").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", deal.id);
  if (error) { log("deal update failed", deal.brand, error.message); return false; }
  Object.assign(deal, patch);
  return true;
}

export async function createDeal(ctx: Ctx, rosterId: string, fields: Record<string, unknown>, source: string, sourceRef: string | null): Promise<Deal | null> {
  const r = ctx.rosterById.get(rosterId);
  const row = { user_id: ctx.ownerId, org_id: ctx.orgId, roster_creator_id: rosterId, owner_id: r?.manager_id || ctx.ownerId, source, source_ref: sourceRef, currency: "USD", ...fields };
  const { data, error } = await ctx.sb.from("projects").insert(row).select(DEAL_COLS).single();
  if (error || !data) { log("deal insert failed", String(fields.brand), error?.message); return null; }
  const d = data as unknown as Deal; d.fee = num(d.fee); d.brand_rate = num(d.brand_rate); d.commission = num(d.commission); d.snaps = d.snaps || {};
  return d;
}

export type EventIn = {
  source: string; ref: string | null; kind: CrmEventKind | string; status?: "applied" | "pending"; deal?: Deal | null; rosterId?: string | null; ownerId?: string | null;
  brand?: string | null; summary: string; payload?: Record<string, unknown>; url?: string | null; at?: string;
};
/** Write one row to the event log. False when this exact event (same ref) is already there. */
export async function logEvent(ctx: Ctx, e: EventIn): Promise<boolean> {
  const { error } = await ctx.sb.from("crm_events").insert({
    org_id: ctx.orgId, source: e.source, source_ref: e.ref, kind: e.kind, status: e.status || "applied", project_id: e.deal?.id || null,
    roster_creator_id: e.rosterId ?? e.deal?.roster_creator_id ?? null, owner_id: e.ownerId ?? e.deal?.owner_id ?? null, brand: e.brand ?? e.deal?.brand ?? null,
    summary: e.summary.slice(0, 400), payload: e.payload || {}, evidence_url: e.url || null, occurred_at: e.at || new Date().toISOString(),
  });
  if (error && error.code !== "23505") log("event insert failed", e.kind, error.message);
  return !error;
}

/**
 * Apply an inbox event. On an existing deal the change is made and logged. With no deal, `create` decides: true makes the
 * deal now (the team's own structured offer email), false parks it for a yes or no on the board.
 */
export async function applyEvent(ctx: Ctx, deals: Deal[], a: {
  kind: CrmEventKind; payload: EventPayload; deal: Deal | null; rosterId: string | null; brand: string | null; ownerId: string | null;
  source: string; ref: string; summary: string; url: string | null; at: string; create: boolean; threadId?: string | null; pendingIfNoDeal?: boolean;
}): Promise<"applied" | "created" | "pending" | "noop"> {
  const eff = eventEffect(a.kind, a.payload, a.deal, { commissionRate: ctx.commissionRate, at: a.at });
  if (a.deal) {
    const patch: Record<string, unknown> = { ...eff.patch, last_activity_at: a.at };
    if (a.threadId && !a.deal.thread_id) patch.thread_id = a.threadId;
    if (!Object.keys(eff.patch).length) { await patchDeal(ctx, a.deal, { last_activity_at: a.at, ...(patch.thread_id ? { thread_id: patch.thread_id } : {}) }); return "noop"; }
    if (!(await logEvent(ctx, { source: a.source, ref: a.ref, kind: a.kind, deal: a.deal, summary: a.summary, payload: { ...a.payload, changed: Object.keys(eff.patch) }, url: a.url, at: a.at, ownerId: a.ownerId }))) return "noop";
    await patchDeal(ctx, a.deal, patch);
    return "applied";
  }
  const canCreate = !!eff.create && !!a.rosterId && !!a.brand;
  if (canCreate && a.create) {
    if (!(await logEvent(ctx, { source: a.source, ref: a.ref, kind: a.kind, rosterId: a.rosterId, brand: a.brand, summary: a.summary, payload: a.payload, url: a.url, at: a.at, ownerId: a.ownerId }))) return "noop";
    // a deal belongs to whoever is working it on email; the creator's manager only stands in when no teammate is on the thread
    const rep = a.ownerId || ctx.rosterById.get(a.rosterId!)?.manager_id || null;
    const d = await createDeal(ctx, a.rosterId!, { ...eff.create, brand: a.brand, thread_id: a.threadId || null, last_activity_at: a.at, ...(rep ? { owner_id: rep } : {}) }, "inbox", a.threadId || a.ref);
    if (!d) return "noop";
    deals.push(d);
    await ctx.sb.from("crm_events").update({ project_id: d.id }).eq("org_id", ctx.orgId).eq("source_ref", a.ref);
    return "created";
  }
  if (eff.create || a.pendingIfNoDeal) {
    const ok = await logEvent(ctx, { source: a.source, ref: a.ref, kind: a.kind, status: "pending", rosterId: a.rosterId, brand: a.brand, summary: a.summary, payload: a.payload, url: a.url, at: a.at, ownerId: a.ownerId });
    return ok ? "pending" : "noop";
  }
  return "noop";
}

// Who is working each brand thread: the teammate on its first message (mail is read oldest first).
// Keyed by deal, and by creator + brand for deals the thread is not linked to yet.
export async function threadOwners(ctx: Ctx): Promise<{ byDeal: Map<string, string>; byKey: Map<string, string> }> {
  const byDeal = new Map<string, string>(), byKey = new Map<string, string>();
  const { data } = await ctx.sb.from("crm_threads").select("project_id,roster_creator_id,brand_key,owner_id,first_at").eq("org_id", ctx.orgId).not("owner_id", "is", null).order("first_at", { ascending: true }).limit(10000);
  for (const t of data || []) {
    if (t.project_id && !byDeal.has(t.project_id)) byDeal.set(t.project_id, t.owner_id);
    const k = `${t.roster_creator_id}|${t.brand_key}`;
    if (t.roster_creator_id && t.brand_key && !byKey.has(k)) byKey.set(k, t.owner_id);
  }
  return { byDeal, byKey };
}

// Credit follows the emails. Deals from the Brand Deal Tracker are left to its sync, where column K wins.
export async function creditFromThreads(ctx: Ctx, deals: Deal[], crmKey: (s: string) => string): Promise<number> {
  const own = await threadOwners(ctx); let moved = 0;
  for (const d of deals) {
    if ((d as any).bookings_ref || d.status === "lost") continue;
    const who = own.byDeal.get(d.id) || own.byKey.get(`${d.roster_creator_id}|${crmKey(d.brand || "")}`);
    if (who && who !== d.owner_id && (await patchDeal(ctx, d, { owner_id: who }))) { d.owner_id = who; moved++; }
  }
  if (moved) log("credit from threads", moved);
  return moved;
}
