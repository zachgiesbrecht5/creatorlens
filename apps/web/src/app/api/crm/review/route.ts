import { NextResponse, type NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { crmUser, canEditDeal } from "@/lib/crm";
import { eventEffect, brandSimilarity, crmKey, type CrmEventKind } from "@creatorlens/engine";

// The yes/no on something the inbox reader found but wouldn't decide alone:
// a new deal read out of a brand thread, or a payment it couldn't pin to one deal.
// POST { id, action: "approve" | "dismiss", creatorId?, brand?, dealId?, rate? }
export async function POST(req: NextRequest) {
  const me = await crmUser(); if (!me) return NextResponse.json({ error: "Not for this account" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const sb = supabaseAdmin(); const now = new Date().toISOString();
  const { data: ev } = await sb.from("crm_events").select("*").eq("id", String(b.id || "")).eq("org_id", me.orgId).eq("status", "pending").maybeSingle();
  if (!ev) return NextResponse.json({ error: "Already handled" }, { status: 404 });
  // whose call it is goes by the event itself (who it was filed for), never by the creator picked in the form
  const { data: filedFor } = ev.roster_creator_id ? await sb.from("roster_creators").select("manager_id").eq("id", ev.roster_creator_id).maybeSingle() : { data: null };
  if (!me.admin && ev.owner_id !== me.id && filedFor?.manager_id !== me.id) return NextResponse.json({ error: "Not yours to decide" }, { status: 403 });
  const rosterId: string | null = b.creatorId || ev.roster_creator_id || null;
  const { data: roster } = rosterId ? await sb.from("roster_creators").select("id,user_id,manager_id,name").eq("id", rosterId).maybeSingle() : { data: null };

  if (b.action === "dismiss") {
    await sb.from("crm_events").update({ status: "dismissed", decided_by: me.id, decided_at: now }).eq("id", ev.id);
    return NextResponse.json({ ok: true });
  }
  const kind = ev.kind as CrmEventKind;
  const payload = { ...(ev.payload || {}), ...(b.rate !== undefined && b.rate !== "" ? { rate: Number(b.rate) } : {}) };
  const brand = String(b.brand || ev.brand || payload.brand || "").trim();
  const opts = { commissionRate: Number(me.settings.commission_rate ?? 0.2), at: ev.occurred_at };

  let dealId: string | null = b.dealId || null;
  if (dealId) {
    const ok = await canEditDeal(me, dealId); if (!ok) return NextResponse.json({ error: "Not yours to change" }, { status: 403 });
    // a person saying "this contract is this deal's" settles the booking date, whatever was on the deal before
    const eff = eventEffect(kind, payload, ok.deal, { ...opts, replace: kind === "signed" });
    if (Object.keys(eff.patch).length) await sb.from("projects").update({ ...eff.patch, last_activity_at: ev.occurred_at, updated_at: now }).eq("id", dealId);
    // next time this payer sends money, it's known whose it is
    if (kind === "payment_in" && payload.payer && brandSimilarity(payload.payer, ok.deal.brand) < 0.7) await sb.from("crm_aliases").upsert({ org_id: me.orgId, kind: "payer", key: crmKey(payload.payer), brand: ok.deal.brand }, { onConflict: "org_id,kind,key" });
    if (kind === "payout" && payload.payee) await sb.from("crm_aliases").upsert({ org_id: me.orgId, kind: "payee", key: crmKey(payload.payee), roster_creator_id: ok.deal.roster_creator_id }, { onConflict: "org_id,kind,key" });
    // money matched to a deal the trackers already show as paid changes nothing on the deal: it's kept as the proof
    if (kind === "payment_in" && !ok.deal.brand_paid_at && !eff.patch.brand_paid_at) await sb.from("projects").update({ brand_paid_at: String(ev.occurred_at).slice(0, 10) }).eq("id", dealId);
  } else {
    if (kind === "payment_in" || kind === "payout") return NextResponse.json({ error: "Pick which deal this money is for" }, { status: 400 });
    if (!roster || roster.user_id !== me.ownerId) return NextResponse.json({ error: "Pick which creator this is for" }, { status: 400 });
    if (!brand) return NextResponse.json({ error: "Brand is required" }, { status: 400 });
    const eff = eventEffect(kind === "booked" || kind === "accepted" || kind === "signed" ? kind : "offer", payload, null, opts);
    if (!eff.create) return NextResponse.json({ error: "Nothing to add" }, { status: 400 });
    const { data: made, error } = await sb.from("projects").insert({
      user_id: me.ownerId, org_id: me.orgId, roster_creator_id: roster.id, owner_id: roster.manager_id || ev.owner_id || me.id, source: "inbox", source_ref: ev.source_ref, currency: "USD",
      brand, thread_id: String(ev.source_ref || "").startsWith("gmail:") ? ev.evidence_url?.split("#all/")[1] || null : null, last_activity_at: ev.occurred_at, ...eff.create,
    }).select("id").single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    dealId = made.id;
  }
  await sb.from("crm_events").update({ status: "applied", project_id: dealId, roster_creator_id: rosterId, brand: brand || ev.brand, decided_by: me.id, decided_at: now }).eq("id", ev.id);
  return NextResponse.json({ ok: true, dealId });
}
