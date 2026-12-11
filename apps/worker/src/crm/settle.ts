// Inbox events that came in before their deal existed wait as "pending" on the board. Most of them are clear (a creator's
// yes, a brand's confirmation) and only lacked a deal to land on: the Brand Deal Tracker or a later email usually adds
// it within a day. This pass looks at them again each run and applies the ones that now have a deal, so nobody has to
// tick them through by hand. A clear yes or confirmation with a rate starts its own deal (in negotiation) once it has
// waited a day with nothing to land on. Payments, payouts and signed contracts with no deal still wait for a person:
// matching money and paperwork to the wrong deal costs more than a short wait.
import { dealForEvent, eventEffect, type CrmEventKind, type EventPayload } from "@creatorlens/engine";
import { type Ctx, type Deal, patchDeal, createDeal, log } from "./store";

const RETRY: CrmEventKind[] = ["accepted", "booked", "offer", "signed", "dates", "content", "live", "invoice", "lost"];
const STARTS_A_DEAL: CrmEventKind[] = ["accepted", "booked", "offer"];

export async function settlePending(ctx: Ctx, deals: Deal[]): Promise<number> {
  const since = new Date(Date.now() - 60 * 864e5).toISOString();
  const { data, error } = await ctx.sb.from("crm_events").select("id,kind,brand,roster_creator_id,owner_id,payload,occurred_at,created_at,source_ref,evidence_url")
    .eq("org_id", ctx.orgId).eq("status", "pending").in("kind", RETRY).gte("created_at", since).order("occurred_at").limit(200);
  if (error) { log("settle read failed", error.message); return 0; }
  let applied = 0, created = 0;
  for (const e of data || []) {
    if (!e.roster_creator_id || !e.brand) continue;
    const kind = e.kind as CrmEventKind; const p = (e.payload || {}) as EventPayload; const at = e.occurred_at || e.created_at;
    const mine = deals.filter((d) => d.roster_creator_id === e.roster_creator_id);
    const deal = dealForEvent(kind, e.brand, mine);
    if (deal) {
      const eff = eventEffect(kind, p, deal, { commissionRate: ctx.commissionRate, at });
      if (Object.keys(eff.patch).length) await patchDeal(ctx, deal, { ...eff.patch, ...(!deal.last_activity_at || deal.last_activity_at < at ? { last_activity_at: at } : {}) });
      await ctx.sb.from("crm_events").update({ status: "applied", project_id: deal.id, decided_at: new Date().toISOString() }).eq("id", e.id);
      applied++; continue;
    }
    // nothing to land on after a day: a clear yes, confirmation or offer with a rate becomes its own deal
    const waited = Date.now() - new Date(e.created_at).getTime() > 864e5;
    if (!waited || !STARTS_A_DEAL.includes(kind) || !(Number(p.rate) > 0)) continue;
    const eff = eventEffect(kind, p, null, { commissionRate: ctx.commissionRate, at });
    if (!eff.create) continue;
    const rep = e.owner_id || ctx.rosterById.get(e.roster_creator_id)?.manager_id || null;
    const d = await createDeal(ctx, e.roster_creator_id, { ...eff.create, brand: e.brand, last_activity_at: at, ...(rep ? { owner_id: rep } : {}) }, "inbox", e.source_ref || e.id);
    if (!d) continue;
    deals.push(d);
    await ctx.sb.from("crm_events").update({ status: "applied", project_id: d.id, decided_at: new Date().toISOString() }).eq("id", e.id);
    created++;
  }
  if (applied || created) log("settled", JSON.stringify({ applied, created }));
  return applied + created;
}
