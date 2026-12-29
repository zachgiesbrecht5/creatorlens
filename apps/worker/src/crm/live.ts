// Content going live. The scanner already re-prints every roster creator and files each sponsored
// post under its brand; a booked deal whose brand shows up in a post published inside the deal's
// window is live, with the post as proof. Repeat deals with one brand each take their own post.
import { dealStage, brandSimilarity, addDays, postsOwed } from "@creatorlens/engine";
import { type Ctx, type Deal, applyEvent, log } from "./store";

export async function detectLive(ctx: Ctx, deals: Deal[]): Promise<number> {
  const open = deals.filter((d) => ["booked", "production"].includes(dealStage(d)));
  if (!open.length) return 0;
  let found = 0;
  for (const rosterId of new Set(open.map((d) => d.roster_creator_id))) {
    const r = ctx.rosterById.get(rosterId); const handle = String(r?.handle || "").replace(/^@/, "");
    if (!handle) continue;
    const { data: cs } = await ctx.sb.from("creators").select("id").ilike("handle", handle).limit(4);
    if (!cs?.length) continue;
    const mine = open.filter((d) => d.roster_creator_id === rosterId).sort((a, b) => String(a.project_month || a.due_at || a.created_at).localeCompare(String(b.project_month || b.due_at || b.created_at)));
    const windowOf = (d: Deal) => (d.project_month ? addDays(d.project_month, -10) : addDays((d.booked_at || d.created_at).slice(0, 10), -21));
    // and not forever: a job from last year whose post was never found shouldn't claim this year's
    const untilOf = (d: Deal) => addDays((d.project_month || d.booked_at || d.created_at).slice(0, 10), 90 + 60 * postsOwed(d.deliverables));
    const since = mine.map(windowOf).sort()[0];
    const { data: posts } = await ctx.sb.from("partnerships").select("brand_id,content_url,content_title,published_at,confidence_label,status").in("creator_id", cs.map((c) => c.id)).gte("published_at", since).order("published_at").limit(400);
    if (!posts?.length) continue;
    const { data: bs } = await ctx.sb.from("brands").select("id,name").in("id", [...new Set(posts.map((p) => p.brand_id).filter(Boolean))]);
    const brandName = new Map((bs || []).map((b) => [b.id, b.name as string]));
    const used = new Set(deals.filter((d) => d.roster_creator_id === rosterId && d.live_url).map((d) => d.live_url));
    for (const d of mine) {
      const from = windowOf(d), until = untilOf(d);
      const owed = postsOwed(d.deliverables);
      const theirs = (posts as any[]).filter((p) => p.content_url && !used.has(p.content_url) && p.status !== "rejected" && p.confidence_label !== "Low" && String(p.published_at).slice(0, 10) >= from && String(p.published_at).slice(0, 10) <= until && brandSimilarity(d.brand, brandName.get(p.brand_id) || "") >= 0.7);
      // a deal for several posts is finished by its last one, and never while the next one is still due
      const post = owed === 1 ? theirs[0] : theirs.length >= owed ? theirs.slice(owed - 1).find((p) => !d.due_at || String(p.published_at).slice(0, 10) >= d.due_at) : null;
      if (!post) continue;
      for (const p of owed === 1 ? [post] : theirs) used.add(p.content_url);
      const day = String(post.published_at).slice(0, 10);
      const res = await applyEvent(ctx, deals, { kind: "live", payload: { live: day, live_url: post.content_url }, deal: d, rosterId, brand: d.brand, ownerId: null, source: "scan", ref: `scan:${d.id}:live`, summary: `Found the ${owed > 1 ? `last of ${owed} posts` : "post"}${post.content_title ? `: ${String(post.content_title).slice(0, 80)}` : ""}`, url: post.content_url, at: new Date(post.published_at).toISOString(), create: false });
      if (res === "applied") found++;
    }
  }
  if (found) log("live posts matched", found);
  return found;
}
