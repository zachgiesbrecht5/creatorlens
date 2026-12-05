import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase";
import { crmUser, mergeSettings } from "@/lib/crm";

// GET                                                       anyone: their own phone alerts, and whether the team's are on
// POST { goal: { month: "2026-12", deals: 20 } }            owners: the month's booking goal
// POST { managerOf: { creatorId, userId, everything? } }    owners: who represents a creator (everything: past deals too)
// POST { alias: { name, creatorId | null } }                owners: a tracker name that matched nobody
// POST { teamPush: true | false }                           owners: phone alerts for the whole team
// POST { push: true | false } | { topic: "new" }            anyone: their own phone alerts
const newTopic = () => "sp-" + randomBytes(12).toString("base64url").replace(/[-_]/g, "x");

export async function GET() {
  const me = await crmUser(); if (!me) return NextResponse.json({ error: "Not for this account" }, { status: 403 });
  const { data: p } = await supabaseAdmin().from("profiles").select("ntfy_topic,crm_push").eq("id", me.id).single();
  return NextResponse.json({ on: !!p?.crm_push && !!p?.ntfy_topic, topic: p?.ntfy_topic || null, team: !!me.settings.push_enabled, admin: me.admin });
}

export async function POST(req: NextRequest) {
  const me = await crmUser(); if (!me) return NextResponse.json({ error: "Not for this account" }, { status: 403 });
  const b = await req.json().catch(() => ({}));
  const sb = supabaseAdmin();
  if (b.goal) {
    if (!me.admin) return NextResponse.json({ error: "Owners set the goal" }, { status: 403 });
    const month = String(b.goal.month || ""); const n = Number(b.goal.deals);
    if (!/^\d{4}-\d{2}$/.test(month) || !isFinite(n) || n < 0 || n > 1000) return NextResponse.json({ error: "Give a number of deals" }, { status: 400 });
    const { data: org } = await sb.from("orgs").select("crm").eq("id", me.orgId).single();
    const goals = { ...(org?.crm?.goals || {}) }; if (n === 0) delete goals[month]; else goals[month] = Math.round(n);
    if (!(await mergeSettings(me.orgId, { goals }))) return NextResponse.json({ error: "Couldn't save the goal. Try again." }, { status: 500 });
    return NextResponse.json({ ok: true });
  }
  if (b.managerOf) {
    if (!me.admin) return NextResponse.json({ error: "Owners assign creators" }, { status: 403 });
    const { data: p } = await sb.from("profiles").select("id,org_id,role").eq("id", String(b.managerOf.userId || "")).maybeSingle();
    if (!p || p.org_id !== me.orgId || p.role === "creator") return NextResponse.json({ error: "That person isn't on the team" }, { status: 400 });
    const { error } = await sb.from("roster_creators").update({ manager_id: p.id }).eq("id", String(b.managerOf.creatorId || "")).eq("user_id", me.ownerId);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    // A hand-off: deals still in flight follow the creator to their new manager, finished ones keep their credit.
    // A correction ("she has always represented them"): every deal moves.
    let q = sb.from("projects").update({ owner_id: p.id }).eq("roster_creator_id", String(b.managerOf.creatorId)).eq("org_id", me.orgId);
    if (!b.managerOf.everything) q = q.in("status", ["negotiating", "confirmed", "in_production"]);
    const { error: e2 } = await q;
    if (e2) return NextResponse.json({ error: e2.message }, { status: 500 });
    // what needs doing for this creator now needs their new manager
    await sb.from("crm_nudges").update({ user_id: p.id }).eq("org_id", me.orgId).eq("roster_creator_id", String(b.managerOf.creatorId)).eq("status", "open");
    return NextResponse.json({ ok: true });
  }
  // a name the trackers use that didn't match anyone: say who it is (or that it's nobody)
  if (b.alias) {
    if (!me.admin) return NextResponse.json({ error: "Owners match names" }, { status: 403 });
    const name = String(b.alias.name || "").trim().slice(0, 60); if (!name) return NextResponse.json({ error: "No name" }, { status: 400 });
    const { data: org } = await sb.from("orgs").select("crm").eq("id", me.orgId).single();
    const add = (list: unknown) => [...new Set([...((list as string[]) || []), name])];
    if (b.alias.creatorId) {
      const { data: r } = await sb.from("roster_creators").select("id,aliases").eq("id", String(b.alias.creatorId)).eq("user_id", me.ownerId).maybeSingle();
      if (!r) return NextResponse.json({ error: "Pick a creator" }, { status: 400 });
      if (!(r.aliases || []).some((a: string) => a.toLowerCase() === name.toLowerCase())) {
        const { error } = await sb.from("roster_creators").update({ aliases: [...(r.aliases || []), name] }).eq("id", r.id);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      }
      // the worker picks the name up on its next read of the trackers; until then it's just hidden from the notice
      await mergeSettings(me.orgId, { sheets_matched: add(org?.crm?.sheets_matched) });
    } else await mergeSettings(me.orgId, { sheets_ignored: add(org?.crm?.sheets_ignored) });
    return NextResponse.json({ ok: true });
  }
  if (b.teamPush !== undefined) {
    if (!me.admin) return NextResponse.json({ error: "Owners switch the team's alerts" }, { status: 403 });
    if (!(await mergeSettings(me.orgId, { push_enabled: !!b.teamPush }))) return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
    return NextResponse.json({ ok: true, team: !!b.teamPush });
  }
  if (b.topic === "new" || b.push !== undefined) {
    const patch: Record<string, unknown> = {};
    if (b.push !== undefined) patch.crm_push = !!b.push;
    const { data: p } = await sb.from("profiles").select("ntfy_topic").eq("id", me.id).single();
    if (b.topic === "new" || (b.push && !p?.ntfy_topic)) patch.ntfy_topic = newTopic();
    const { error } = await sb.from("profiles").update(patch).eq("id", me.id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const topic = (patch.ntfy_topic as string) || p?.ntfy_topic || null;
    return NextResponse.json({ ok: true, topic, on: b.push !== undefined ? !!b.push && !!topic : undefined });
  }
  return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
}
