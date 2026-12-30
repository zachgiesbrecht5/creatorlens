import { NextResponse, type NextRequest } from "next/server";
import { isMarkedPaid, nameKey } from "@creatorlens/engine";
import { currentAccess, supabaseAdmin } from "@/lib/supabase";

// The house settles what the scanner was not sure about. Every action is recorded on the row with who and when,
// and none of them deletes anything.
//   { kind: "deal",   id, action: "confirm" | "reject" }          the brand is right / this is not a deal
//   { kind: "deal",   id, action: "name", brand }                 it is a deal, with this brand
//   { kind: "deal",   id, action: "plain" }                       the video is marked as paid, but this brand only gave a code or a gift
//   { kind: "brand",  id, action: "keep" | "hide" }               a real company / not a company
//   { kind: "shadow", id, verdict: "v1" | "v2" | "both" | "neither" }   which detector read a post correctly
/** A deal a person has settled is certain, whatever the scanner made of it: otherwise the wall keeps showing the old doubt. */
const certain = (r: { signal_type?: string | null; confidence_score?: number | null }) => ({
  confidence_label: "High", confidence_score: Math.max(8, Number(r.confidence_score || 0)), ...(isMarkedPaid(r.signal_type) ? { relationship: "confirmed_paid" } : {}),
  signal_type: isMarkedPaid(r.signal_type) ? "YouTube paid-promotion label" : /brand guessed|^paid disclosure/i.test(String(r.signal_type || "")) ? "Paid - explicit" : String(r.signal_type || "Paid - explicit").replace(/, brand unclear$/i, ""),
});
const key = nameKey;

export async function POST(req: NextRequest) {
  const { profile, insider } = await currentAccess();
  if (!profile || !insider) return NextResponse.json({ error: "House only" }, { status: 403 });
  const { kind, id, action, brand, verdict } = await req.json().catch(() => ({}));
  const admin = supabaseAdmin(), at = new Date().toISOString();
  const fail = (m: string, status = 400) => NextResponse.json({ error: m }, { status });
  if (!id) return fail("id required");
  let note: string | undefined;

  if (kind === "shadow") {
    if (!["v1", "v2", "both", "neither"].includes(verdict)) return fail("Unknown verdict");
    const { error } = await admin.from("detector_shadow").update({ verdict }).eq("id", id);
    return error ? fail(error.message, 500) : NextResponse.json({ ok: true });
  }

  if (kind === "brand") {
    if (action !== "keep" && action !== "hide") return fail("Unknown action");
    const patch = action === "keep" ? { is_junk: false, review_reason: null, junk_reason: `Kept by a person on ${at.slice(0, 10)}` } : { is_junk: true, review_reason: null, junk_reason: `Hidden by a person on ${at.slice(0, 10)}` };      // no names here: every signed-in account can read this table
    const { error } = await admin.from("brands").update(patch).eq("id", id);
    if (error) return fail(error.message, 500);
  } else if (kind === "deal") {
    const { data: row } = await admin.from("partnerships").select("id,creator_id,brand_id,content_id,signal_type,confidence_score").eq("id", id).maybeSingle();
    if (!row) return fail("Not found", 404);
    const settled = { needs_review: false, reviewed_by: profile.id, reviewed_at: at };
    const save = async (rowId: string, patch: Record<string, unknown>) => (await admin.from("partnerships").update({ ...patch, ...settled }).eq("id", rowId)).error?.message || null;
    let error: string | null = null;
    /** Someone has just said this company paid for this post. If the name is hidden for everyone, that is a second decision: it goes on the brand list. */
    const show = async (brandId: string, hidden: boolean | null) => { if (hidden) { await admin.from("brands").update({ review_reason: `Hidden today, but a person named it on a paid post on ${at.slice(0, 10)}` }).eq("id", brandId); note = "This name is hidden on every print. Choose keep on the brand list to show it."; } };
    if (action === "name") {
      const name = String(brand || "").replace(/^@/, "").trim(), k = key(name);
      if (k.length < 2 || name.length > 60) return fail("Type the brand's name");
      let home = k; for (let i = 0; i < 5; i++) { const { data: pair } = await admin.from("brand_merges").select("main_key").eq("second_key", home).maybeSingle(); if (!pair) break; home = pair.main_key; }      // "Samsung Mobile" is filed under Samsung
      const find = async (key: string) => (await admin.from("brands").select("id,is_junk").eq("key", key).maybeSingle()).data;
      let b = (await find(home)) || (home !== k ? await find(k) : null);
      if (!b) b = (await admin.from("brands").insert({ key: k, name }).select("id,is_junk").single()).data;
      if (!b) return fail("Could not save that brand", 500);
      const { data: twin } = await admin.from("partnerships").select("id,signal_type,confidence_score").eq("creator_id", row.creator_id).eq("brand_id", b.id).eq("content_id", row.content_id).neq("id", row.id).maybeSingle();
      if (twin) {                                                         // that brand is already on this post: confirm it and retire the unsure row
        error = await save(twin.id, { status: "confirmed", status_reason: "reviewed: named", ...certain({ signal_type: row.signal_type, confidence_score: twin.confidence_score }) });
        error ||= await save(row.id, { status: "rejected", status_reason: "reviewed: same post, named" });
      } else error = await save(row.id, { brand_id: b.id, status: "confirmed", status_reason: "reviewed: named", ...certain(row) });
      if (!error) await show(b.id, b.is_junk);
    } else if (action === "confirm") {
      const { data: b } = await admin.from("brands").select("name,is_junk").eq("id", row.brand_id).maybeSingle();
      if (/^\(/.test(b?.name || "(")) return fail("This post names no brand. Type the right one instead.");
      error = await save(row.id, { status: "confirmed", status_reason: "reviewed", ...certain(row) });
      if (!error) await show(row.brand_id, b?.is_junk ?? false);
    }
    else if (action === "plain") error = await save(row.id, { status: "confirmed", status_reason: "reviewed: not who paid" });
    else if (action === "reject") error = await save(row.id, { status: "rejected", status_reason: "reviewed-not-a-deal" });      // about the post, not only this brand: the scanner looks for this reason
    else return fail("Unknown action");
    if (error) return fail(error, 500);
  } else return fail("Unknown kind");

  await admin.rpc("refresh_brand_wall").then(() => {}, () => {});
  return NextResponse.json({ ok: true, ...(note ? { note } : {}) });
}
