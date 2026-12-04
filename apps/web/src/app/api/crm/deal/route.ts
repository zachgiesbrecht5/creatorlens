import { NextResponse, type NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { crmUser, canEditDeal } from "@/lib/crm";
import { dealStage, stagePatch, STAGES, STAGE_LABEL, type Stage } from "@creatorlens/engine";

const TEXT = ["brand", "title", "deliverables", "usage", "notes", "currency", "live_url", "contact_name", "contact_email", "lost_reason"] as const;
const DATES = ["due_at", "go_live_at", "live_at", "invoice_sent_at", "payment_due_at", "brand_paid_at", "paid_at", "project_month"] as const;
const NUMS = ["brand_rate", "fee", "commission", "net_terms"] as const;
const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

// GET ?id=  -> the deal's activity, calls and conversation, for the drawer
export async function GET(req: NextRequest) {
  const me = await crmUser(); if (!me) return NextResponse.json({ error: "Not for this account" }, { status: 403 });
  const id = req.nextUrl.searchParams.get("id") || "";
  const ok = await canEditDeal(me, id); if (!ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const sb = supabaseAdmin();
  const [{ data: events }, { data: calls }, { data: threads }] = await Promise.all([
    sb.from("crm_events").select("id,source,kind,status,summary,evidence_url,occurred_at,payload").eq("project_id", id).order("occurred_at", { ascending: false }).limit(40),
    sb.from("crm_calls").select("id,title,starts_at,rrule,notes,notes_url").eq("project_id", id).order("starts_at", { ascending: false }).limit(10),
    sb.from("crm_threads").select("thread_id,subject,messages,last_inbound_at,last_outbound_at,counterpart").eq("project_id", id).order("updated_at", { ascending: false }).limit(6),
  ]);
  const mail = (t: string) => (me.mailbox ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(me.mailbox)}#all/${t}` : null);
  return NextResponse.json({
    events: (events || []).map((e) => ({ id: e.id, source: e.source, kind: e.kind, status: e.status, summary: e.summary, url: e.evidence_url, at: e.occurred_at })),
    calls: calls || [], threads: (threads || []).map((t) => ({ ...t, url: mail(t.thread_id) })),
    snaps: Object.keys(ok.deal.snaps || {}),
  });
}

// POST { id?, rosterCreatorId?, stage?, action?: "merge" | "remove", intoId?, ...fields }
export async function POST(req: NextRequest) {
  const me = await crmUser(); if (!me) return NextResponse.json({ error: "Not for this account" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const sb = supabaseAdmin(); const now = new Date().toISOString();

  const fields: Record<string, unknown> = {};
  for (const k of TEXT) if (b[k] !== undefined) fields[k] = b[k] === "" || b[k] == null ? null : String(b[k]).slice(0, k === "notes" || k === "deliverables" || k === "usage" ? 2000 : 200);
  for (const k of DATES) if (b[k] !== undefined) { if (b[k] === "" || b[k] == null) fields[k] = null; else if (isDate(b[k])) fields[k] = b[k]; else return NextResponse.json({ error: `${k} isn't a date` }, { status: 400 }); }
  for (const k of NUMS) if (b[k] !== undefined) { const n = b[k] === "" || b[k] == null ? null : Number(b[k]); if (n != null && (!isFinite(n) || n < 0)) return NextResponse.json({ error: `${k} isn't a number` }, { status: 400 }); fields[k] = n; }
  if (b.owner_id !== undefined) {
    const { data: p } = b.owner_id ? await sb.from("profiles").select("id,org_id,role").eq("id", b.owner_id).maybeSingle() : { data: null };
    if (b.owner_id && (!p || p.org_id !== me.orgId || p.role === "creator")) return NextResponse.json({ error: "That person isn't on the team" }, { status: 400 });
    fields.owner_id = b.owner_id || null;
  }
  if (fields.currency && !["USD", "CAD"].includes(String(fields.currency))) delete fields.currency;
  // "Removed" and "Merged" are how a deal is kept off the board for good; a typed reason can't claim them
  if (typeof fields.lost_reason === "string" && /^(removed|merged)\b/i.test(fields.lost_reason)) fields.lost_reason = `Reason: ${fields.lost_reason}`;
  const rate = Number(me.settings.commission_rate ?? 0.2);

  // ── new deal, typed in ──
  if (!b.id) {
    const { data: r } = await sb.from("roster_creators").select("id,user_id,manager_id").eq("id", String(b.rosterCreatorId || "")).maybeSingle();
    if (!r || r.user_id !== me.ownerId) return NextResponse.json({ error: "Pick a creator" }, { status: 400 });
    if (!me.admin && r.manager_id !== me.id) return NextResponse.json({ error: "That creator isn't yours" }, { status: 403 });
    if (!fields.brand) return NextResponse.json({ error: "Brand is required" }, { status: 400 });
    const stage: Stage = STAGES.includes(b.stage) ? b.stage : "negotiating";
    const gross = fields.brand_rate as number | null | undefined;
    const row: Record<string, unknown> = {
      user_id: me.ownerId, org_id: me.orgId, roster_creator_id: r.id, owner_id: fields.owner_id ?? me.id, source: "manual", currency: "USD", visible: stage !== "negotiating", last_activity_at: now,
      ...fields, ...stagePatch(stage, me.today),
      ...(gross != null && fields.commission == null ? { commission: +(gross * rate).toFixed(2) } : {}), ...(gross != null && fields.fee == null ? { fee: +(gross * (1 - rate)).toFixed(2) } : {}),
      ...(stage !== "negotiating" ? { booked_at: now } : {}),
    };
    const { data, error } = await sb.from("projects").insert(row).select("id").single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    await sb.from("crm_events").insert({ org_id: me.orgId, source: "manual", kind: "created", project_id: data.id, roster_creator_id: r.id, owner_id: me.id, brand: String(fields.brand), summary: `${me.name.split(" ")[0]} added it by hand`, decided_by: me.id });
    return NextResponse.json({ ok: true, id: data.id });
  }

  const ok = await canEditDeal(me, String(b.id)); if (!ok) return NextResponse.json({ error: "Not yours to change" }, { status: 403 });
  const deal = ok.deal;

  // ── this is the same deal as another one: fold it in ──
  if (b.action === "merge") {
    const into = await canEditDeal(me, String(b.intoId || "")); if (!into || into.deal.id === deal.id) return NextResponse.json({ error: "Pick the deal to merge into" }, { status: 400 });
    if (into.deal.roster_creator_id !== deal.roster_creator_id) return NextResponse.json({ error: "Those are different creators" }, { status: 400 });
    const t = into.deal; const move: Record<string, unknown> = {}; const snaps = { ...(t.snaps || {}) }; const freed: Record<string, unknown> = {}; const leftSnaps = { ...(deal.snaps || {}) };
    // each tracker row can belong to one deal: the kept deal takes the links it doesn't have yet
    for (const [col, src] of [["tracker_ref", "tracker"], ["bookings_ref", "bookings"], ["ledger_ref", "ledger"]] as const) if (deal[col] && !t[col]) { move[col] = deal[col]; freed[col] = null; if (deal.snaps?.[src]) snaps[src] = deal.snaps[src]; delete leftSnaps[src]; }
    for (const k of ["deliverables", "usage", "notes", "due_at", "go_live_at", "live_at", "live_url", "brand_rate", "fee", "commission", "net_terms", "invoice_sent_at", "payment_due_at", "brand_paid_at", "paid_at", "booked_month", "project_month", "ledger_status", "thread_id", "contact_email", "contact_name", "title"]) if ((t[k] == null || t[k] === "") && deal[k] != null && deal[k] !== "") move[k] = deal[k];
    // the creator's cut is whatever their own project tracker says (it's what they see in their portal)
    if (move.tracker_ref) move.fee = deal.fee; else if (t.tracker_ref) delete move.fee;
    if (deal.booked_at && (!t.booked_at || deal.booked_at < t.booked_at)) move.booked_at = deal.booked_at;
    // the stage a merged deal lands on is the further of the two
    const rank = (s: string) => ["negotiating", "confirmed", "in_production", "delivered", "invoiced", "paid"].indexOf(s);
    if (rank(deal.status) > rank(t.status)) move.status = deal.status;
    if (deal.visible && !t.visible) move.visible = true;      // if the creator could see either one in their portal, they still can
    // 1) let go of the links, 2) hand them to the kept deal, 3) only then retire the duplicate
    if (Object.keys(freed).length) { const { error } = await sb.from("projects").update({ ...freed, snaps: leftSnaps, updated_at: now }).eq("id", deal.id); if (error) return NextResponse.json({ error: error.message }, { status: 500 }); }
    const { error } = await sb.from("projects").update({ ...move, snaps, last_activity_at: now, updated_at: now }).eq("id", t.id);
    if (error) {
      if (Object.keys(freed).length) await sb.from("projects").update({ ...Object.fromEntries(Object.keys(freed).map((k) => [k, deal[k]])), snaps: deal.snaps || {} }).eq("id", deal.id);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    await Promise.all([
      sb.from("crm_events").update({ project_id: t.id }).eq("project_id", deal.id),
      sb.from("crm_calls").update({ project_id: t.id }).eq("project_id", deal.id),
      sb.from("crm_threads").update({ project_id: t.id }).eq("project_id", deal.id),
    ]);
    // a duplicate that still holds a tracker row the kept deal already has its own of can't be deleted,
    // or the next read of that tracker would bring it straight back: it's kept, hidden, as merged
    const stillLinked = (["tracker_ref", "bookings_ref", "ledger_ref"] as const).some((c) => deal[c] && !(c in freed));
    const { error: de } = stillLinked
      ? await sb.from("projects").update({ status: "lost", lost_reason: "Merged", visible: false, updated_at: now }).eq("id", deal.id)
      : await sb.from("projects").delete().eq("id", deal.id);
    if (de) return NextResponse.json({ error: de.message }, { status: 500 });
    await sb.from("crm_events").insert({ org_id: me.orgId, source: "manual", kind: "edit", project_id: t.id, roster_creator_id: t.roster_creator_id, owner_id: me.id, brand: t.brand, summary: `${me.name.split(" ")[0]} merged "${deal.brand}" into this`, decided_by: me.id });
    return NextResponse.json({ ok: true, id: t.id });
  }
  // ── not a real deal: take it off the board. It keeps its sheet links so the next sync doesn't bring it back. ──
  if (b.action === "remove") {
    await sb.from("projects").update({ status: "lost", lost_reason: "Removed", visible: false, updated_at: now }).eq("id", deal.id);
    await sb.from("crm_events").insert({ org_id: me.orgId, source: "manual", kind: "stage", project_id: deal.id, roster_creator_id: deal.roster_creator_id, owner_id: me.id, brand: deal.brand, summary: `${me.name.split(" ")[0]} removed it from the board`, decided_by: me.id });
    return NextResponse.json({ ok: true, stage: "lost" });
  }

  const patch: Record<string, unknown> = { ...fields };
  let moved: Stage | null = null;
  if (b.stage && (STAGES.includes(b.stage) || b.stage === "lost")) {
    const target = b.stage as Stage; const at = STAGES.indexOf(target);
    // going back clears the dated facts that had carried it further
    if (target !== "lost") {
      if (at < STAGES.indexOf("paid_out")) patch.paid_at = null;
      if (at < STAGES.indexOf("paid")) patch.brand_paid_at = null;
      if (at < STAGES.indexOf("invoiced")) patch.invoice_sent_at = null;
      if (at < STAGES.indexOf("live")) { patch.live_at = null; patch.live_url = null; }
    }
    const sp = stagePatch(target, me.today);
    for (const [k, v] of Object.entries(sp)) { if ((DATES as readonly string[]).includes(k) && deal[k] && patch[k] !== null) continue; patch[k] = v; }
    // "visible" is the creator's own portal. A deal that only exists in the team's trackers stays out of it until their project tracker has it.
    const agencySide = !deal.tracker_ref && ["ledger", "bookings"].includes(deal.source);
    if (target !== "negotiating" && target !== "lost") { if (!agencySide) patch.visible = true; if (!deal.booked_at) patch.booked_at = now; }
    // picking a stage brings back a deal that was taken off the board
    if (target !== "lost" && deal.lost_reason && fields.lost_reason === undefined) patch.lost_reason = null;
    if (target === "lost") {
      // an invoice or a payment outranks "lost": say so and change nothing, instead of half-hiding a deal with money in it
      const would = dealStage({ ...deal, ...patch } as Parameters<typeof dealStage>[0]);
      if (would !== "lost") return NextResponse.json({ ok: true, stage: would, note: `It's already at ${STAGE_LABEL[would]}, so it stays on the board. If the brand cancelled, set the payment tracker's status to Cancelled, or use "Not a real deal".` });
      patch.visible = false;
    }
    moved = target;
  }
  if (fields.brand_rate != null && fields.fee === undefined && fields.commission === undefined && deal.brand_rate == null && deal.fee == null) { patch.commission = +(Number(fields.brand_rate) * rate).toFixed(2); patch.fee = +(Number(fields.brand_rate) * (1 - rate)).toFixed(2); }
  if (!Object.keys(patch).length) return NextResponse.json({ ok: true, stage: dealStage(deal) });
  const { data: after, error } = await sb.from("projects").update({ ...patch, last_activity_at: now, updated_at: now }).eq("id", deal.id).select("status,live_at,invoice_sent_at,brand_paid_at,paid_at,ledger_status,lost_reason").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const stage = dealStage(after) as Stage;
  const changed = Object.keys(fields);
  await sb.from("crm_events").insert({
    org_id: me.orgId, source: "manual", kind: moved ? "stage" : "edit", project_id: deal.id, roster_creator_id: deal.roster_creator_id, owner_id: me.id, brand: deal.brand, decided_by: me.id,
    summary: moved ? `${me.name.split(" ")[0]} moved it to ${STAGE_LABEL[moved]}` : `${me.name.split(" ")[0]} changed ${changed.map((k) => k.replace(/_at$/, "").replace(/_/g, " ")).join(", ")}`, payload: { fields: changed, stage: moved },
  });
  // the trackers can hold a deal further along than where it was just put; say so instead of looking broken
  const held = moved && stage !== moved ? (after.ledger_status ? `The payment tracker says "${after.ledger_status}", so it stays in ${STAGE_LABEL[stage]}.` : `It's already further along, so it stays in ${STAGE_LABEL[stage]}.`) : null;
  return NextResponse.json({ ok: true, stage, note: held });
}
