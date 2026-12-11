import { NextResponse, type NextRequest } from "next/server";
import { addDays } from "@creatorlens/engine";
import { supabaseAdmin } from "@/lib/supabase";
import { crmUser, mergeSettings } from "@/lib/crm";
import { SCORE_ITEMS } from "@/lib/crm-plan";

// POST { day: { date: "2026-12-11", counts: { pitch: 7, ... } } }       anyone: their own scorecard, this week or last
// POST { review: { creatorId, brands, points, rates, outreach, quarter_usd, keep } }   owners, or the creator's manager
// POST { quiet: [creatorId, ...] }                                        owners: the five creators getting extra attention
export async function POST(req: NextRequest) {
  const me = await crmUser(); if (!me) return NextResponse.json({ error: "Not for this account" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const sb = supabaseAdmin();

  if (b.day) {
    const date = String(b.day.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > me.today || date < addDays(me.today, -14)) return NextResponse.json({ error: "Only the last two weeks can be filled in" }, { status: 400 });
    const counts: Record<string, number> = {};
    for (const it of SCORE_ITEMS) { const v = Math.round(Number(b.day.counts?.[it.key])); if (Number.isFinite(v) && v > 0) counts[it.key] = Math.min(v, 999); }
    const { error } = await sb.from("crm_daily").upsert({ org_id: me.orgId, user_id: me.id, day: date, counts, updated_at: new Date().toISOString() }, { onConflict: "user_id,day" });
    if (error) return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (b.review) {
    const id = String(b.review.creatorId || "");
    const { data: r } = await sb.from("roster_creators").select("id,manager_id").eq("id", id).eq("user_id", me.ownerId).maybeSingle();
    if (!r) return NextResponse.json({ error: "Pick a creator" }, { status: 400 });
    if (!me.admin && r.manager_id !== me.id) return NextResponse.json({ error: "Only their manager or an owner can review" }, { status: 403 });
    const int = (v: unknown, max: number) => { const n = Math.round(Number(v)); return v === "" || v == null || !Number.isFinite(n) || n < 0 ? null : Math.min(n, max); };
    const text = (v: unknown) => String(v ?? "").trim().slice(0, 600);
    const keep = ["yes", "watch", "no"].includes(String(b.review.keep)) ? String(b.review.keep) : "";
    const review = { brands: int(b.review.brands, 500), points: text(b.review.points), rates: text(b.review.rates), outreach: int(b.review.outreach, 500), quarter_usd: int(b.review.quarter_usd, 10_000_000), keep, reviewed_at: new Date().toISOString(), reviewed_by: me.id };
    const { error } = await sb.from("roster_creators").update({ crm_review: review }).eq("id", r.id);
    if (error) return NextResponse.json({ error: "Couldn't save the review. Try again." }, { status: 500 });
    return NextResponse.json({ ok: true, review });
  }

  if (b.quiet) {
    if (!me.admin) return NextResponse.json({ error: "Owners choose the five" }, { status: 403 });
    const ids = [...new Set(((b.quiet as unknown[]) || []).map(String))].slice(0, 5);
    if (ids.length) {
      const { data } = await sb.from("roster_creators").select("id").eq("user_id", me.ownerId).in("id", ids);
      if ((data || []).length !== ids.length) return NextResponse.json({ error: "Pick creators on the roster" }, { status: 400 });
    }
    if (!(await mergeSettings(me.orgId, { plan: { ...(me.settings.plan || {}), quiet: ids } }))) return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
}
