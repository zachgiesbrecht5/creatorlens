import { NextResponse, type NextRequest } from "next/server";
import { addWorkdays, crmKey } from "@creatorlens/engine";
import { supabaseAdmin } from "@/lib/supabase";
import { crmUser, mergeSettings } from "@/lib/crm";
import { CREATOR_OK, PLAY_KINDS } from "@/lib/crm-format";

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const words = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

// One line on the queue, moved by a person. Nothing here emails anyone or touches the deal itself.
// POST { id, action: "sent" | "done" | "reopen" | "snooze" | "lost" | "drop" | "edit", until?, note?, due_on?, owner_id?, creator_ok? }
// POST { add: { kind, brand, title, creator, due_on, owner_id, why } }     a line of your own
// POST { draft: "userId|draftId" }                                       this draft is fine, stop flagging it
// POST { drafts: true | false }                                          check my own saved drafts, or stop
export async function POST(req: NextRequest) {
  const me = await crmUser(); if (!me) return NextResponse.json({ error: "Not for this account" }, { status: 403 });
  const b = await req.json().catch(() => ({})); const sb = supabaseAdmin(); const now = new Date().toISOString(); const first = me.name.split(" ")[0];
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
  const teammate = async (id: unknown) => { const { data: p } = await sb.from("profiles").select("id,org_id,role").eq("id", String(id || "")).maybeSingle(); return p && p.org_id === me.orgId && p.role !== "creator" ? p.id as string : null; };

  if (typeof b.drafts === "boolean") {
    const on = new Set<string>((me.settings.drafts_for as string[]) || []); if (b.drafts) on.add(me.id); else on.delete(me.id);
    if (!(await mergeSettings(me.orgId, { drafts_for: [...on] }))) return bad("Couldn't save. Try again.", 500);
    if (!b.drafts) await sb.from("crm_drafts").delete().eq("org_id", me.orgId).eq("user_id", me.id);
    return NextResponse.json({ ok: true });
  }

  if (b.draft) {
    const [user, id] = String(b.draft).split("|"); if (!user || !id) return bad("Which draft?");
    if (user !== me.id) return bad("Only the person whose draft it is can clear it", 403);
    const { error } = await sb.from("crm_drafts").update({ hidden: true, updated_at: now }).eq("org_id", me.orgId).eq("user_id", user).eq("draft_id", id);
    return error ? bad("Couldn't save. Try again.", 500) : NextResponse.json({ ok: true });
  }

  if (b.add) {
    const a = b.add; const brand = words(a.brand, 80), title = words(a.title, 140);
    if (!brand || !title) return bad("Say what to do and which brand it's for");
    const { data: r } = await sb.from("roster_creators").select("id,manager_id,crm_status").eq("id", String(a.creator || "")).eq("user_id", me.ownerId).maybeSingle();
    if (!r || r.crm_status !== "active") return bad("Pick a creator who's on the roster");
    if (!me.admin && r.manager_id !== me.id) return bad("That creator isn't yours", 403);
    const owner = me.admin ? (await teammate(a.owner_id)) || me.id : me.id;
    const { error } = await sb.from("crm_plays").insert({ org_id: me.orgId, kind: (PLAY_KINDS as string[]).includes(a.kind) ? a.kind : "recover", origin: "manual", dedupe_key: `manual:${crmKey(brand)}:${r.id}:${Date.now()}`, owner_id: owner, roster_creator_id: r.id, brand, title, why: words(a.why, 300) || null, due_on: isDate(a.due_on) ? a.due_on : me.today, facts: [{ text: `Added by ${first}`, date: me.today }] });
    return error ? bad("Couldn't save. Try again.", 500) : NextResponse.json({ ok: true });
  }

  const { data: p } = await sb.from("crm_plays").select("id,title,brand,status,owner_id,project_id,roster_creator_id,note").eq("id", String(b.id || "")).eq("org_id", me.orgId).maybeSingle();
  if (!p) return bad("That line is gone", 404);
  if (!me.admin && p.owner_id !== me.id) {
    const { data: r } = p.roster_creator_id ? await sb.from("roster_creators").select("manager_id").eq("id", p.roster_creator_id).maybeSingle() : { data: null };
    if (r?.manager_id !== me.id) return bad("Not yours to change", 403);
  }
  const note = b.note !== undefined ? words(b.note, 400) || null : undefined; const patch: Record<string, unknown> = {}; let said = "";
  switch (b.action) {
    case "sent": Object.assign(patch, { status: "waiting", status_at: now, due_on: addWorkdays(me.today, 5), snoozed_until: null }); said = "sent, waiting on them"; break;
    case "done": Object.assign(patch, { status: "cleared", status_at: now, closed_by: me.id }); said = "done"; break;
    case "reopen": Object.assign(patch, { status: "open", status_at: now, due_on: me.today, snoozed_until: null, closed_by: null, won_project_id: null }); said = "back on the list"; break;
    case "snooze": if (!isDate(b.until) || b.until <= me.today) return bad("Pick a day after today"); Object.assign(patch, { snoozed_until: b.until }); said = `put off to ${b.until}`; break;
    case "lost": Object.assign(patch, { status: "lost", status_at: now, closed_by: me.id, ...(note ? { note } : {}) }); said = "they said no"; break;
    case "drop": Object.assign(patch, { status: "dropped", status_at: now, closed_by: me.id, ...(note ? { note } : {}) }); said = "not doing it"; break;
    case "edit":
      if (note !== undefined) patch.note = note;
      if (b.due_on !== undefined) { if (!isDate(b.due_on)) return bad("That isn't a date"); Object.assign(patch, { due_on: b.due_on, snoozed_until: null }); }
      if (b.creator_ok !== undefined) { if (!(b.creator_ok in CREATOR_OK)) return bad("Pick one of the answers"); patch.creator_ok = b.creator_ok; }
      if (b.owner_id !== undefined) { if (!me.admin) return bad("Owners hand lines over", 403); const o = await teammate(b.owner_id); if (!o) return bad("That person isn't on the team"); patch.owner_id = o; }
      break;
    default: return bad("Nothing to change");
  }
  if (!Object.keys(patch).length) return bad("Nothing to change");
  const { error } = await sb.from("crm_plays").update({ ...patch, updated_at: now }).eq("id", p.id); if (error) return bad("Couldn't save. Try again.", 500);
  // kept beside the deal's own history when there is one, so it's clear later who did what
  if (said) await sb.from("crm_events").insert({ org_id: me.orgId, source: "plays", kind: "play", project_id: p.project_id, roster_creator_id: p.roster_creator_id, owner_id: me.id, brand: p.brand, summary: `${first}: "${p.title}", ${said}`, payload: { play: p.id, from: p.status, action: b.action, ...(note ? { note } : {}) }, decided_by: me.id });
  return NextResponse.json({ ok: true });
}
