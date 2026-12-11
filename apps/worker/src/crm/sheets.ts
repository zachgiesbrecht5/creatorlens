// The three trackers the team already keeps, read into one set of deals:
//   each creator's project tracker   -> content: deliverables, due and live dates, progress
//   the Brand Deal Tracker           -> bookings: what was booked, in which month, at what rate
//   the Invoice + Payment Tracker    -> money: terms, expected and actual payment, paid to creator
// A row links to the deal it describes (same creator, brand, month, compatible amount) or starts a new one.
// Each field is merged three ways against what that sheet said last time, so edits made in the app or
// by the inbox reader survive until someone changes that cell. Nothing is ever written back to a sheet.
import {
  crmKey, parseBookings, parseLedger, parseProjectTracker, matchCreator, linkRows, facetScore, mergeFromSource, ledgerStage, dealStage, offBooks, monthsIn, monthLabel, addDays, money, STAGES,
  type Facet,
} from "@creatorlens/engine";
import { googleToken, sheetTabs, sheetValues } from "./google";
import { type Ctx, type Deal, patchDeal, createDeal, saveSettings, logEvent, log, threadOwners } from "./store";

type Source = "tracker" | "bookings" | "ledger";
type RefCol = "tracker_ref" | "bookings_ref" | "ledger_ref";
type SourceRow = {
  key: string; rosterId: string; facet: Facet; next: Record<string, unknown>; create: Record<string, unknown>; fill: string[]; allowCreate: boolean;
  /** extra fields to write, given the deal as it will be after the merge */
  after?: (d: Deal, state: { created: boolean; firstLink: boolean }) => Record<string, unknown>;
  /** fields this tracker must leave alone on this deal, because another tracker owns them */
  skip?: (d: Deal) => string[];
};
const LABEL: Record<Source, string> = { tracker: "the project tracker", bookings: "the Brand Deal Tracker", ledger: "the Invoice + Payment Tracker" };

function monthOf(d: Deal): string | null {
  const yr = d.title?.match(/\b(20\d{2})\b/)?.[1]; const m = monthsIn(d.title || "")[0];
  if (yr && m) return `${yr}-${String(m).padStart(2, "0")}-01`;
  const any = d.due_at || d.go_live_at;
  return any ? any.slice(0, 7) + "-01" : null;
}
const facetOf = (d: Deal) => ({ id: d.id, brand: d.brand, month: d.project_month || monthOf(d), amount: d.brand_rate, booked: d.booked_month });
const k2 = (rosterId: string, key: string) => `${rosterId}|${key}`;

async function syncSource(ctx: Ctx, deals: Deal[], source: Source, refCol: RefCol, rows: SourceRow[], opts: { initial: boolean; allKeys: Set<string> | null; staleFor?: (d: Deal) => boolean }) {
  const stats = { updated: 0, linked: 0, created: 0, removed: 0 };
  const byKey = new Map<string, Deal>(); for (const d of deals) if (d[refCol]) byKey.set(k2(d.roster_creator_id, d[refCol]!), d);

  const write = async (d: Deal, row: SourceRow, firstLink: boolean) => {
    const prev = (d.snaps?.[source] as Record<string, unknown> | undefined) || null;
    const patch = mergeFromSource(prev, row.next, d as unknown as Record<string, unknown>, row.fill);
    for (const k of row.skip?.(d) || []) delete patch[k];
    const extra = row.after?.({ ...d, ...patch } as Deal, { created: false, firstLink }) || {};
    const snapChanged = JSON.stringify(prev) !== JSON.stringify(row.next);
    const all: Record<string, unknown> = { ...patch, ...extra };
    if (d[refCol] !== row.key) all[refCol] = row.key;
    if (snapChanged) all.snaps = { ...(d.snaps || {}), [source]: row.next };
    if (!Object.keys(all).length) return;
    const statusWas = d.ledger_status;
    if (await patchDeal(ctx, d, all)) {
      if (Object.keys(patch).length || Object.keys(extra).length) stats.updated++;
      if (!opts.initial && source === "ledger" && patch.ledger_status && patch.ledger_status !== statusWas)
        await logEvent(ctx, { source: "sheet", ref: `ledger:${d.id}:${String(patch.ledger_status).toLowerCase()}`, kind: "stage", deal: d, summary: `The payment tracker now says "${patch.ledger_status}"`, payload: { from: statusWas, to: patch.ledger_status } });
    }
  };

  const byCreator = new Map<string, SourceRow[]>(); for (const r of rows) (byCreator.get(r.rosterId) || byCreator.set(r.rosterId, []).get(r.rosterId)!).push(r);
  for (const [rosterId, list] of byCreator) {
    const fresh: SourceRow[] = [];
    for (const row of list) { const d = byKey.get(k2(rosterId, row.key)); if (d) await write(d, row, false); else fresh.push(row); }
    if (!fresh.length) continue;
    const free = deals.filter((d) => d.roster_creator_id === rosterId && !d[refCol] && !offBooks(d));
    const links = linkRows(fresh.map((r) => r.facet), free.map(facetOf));
    for (let i = 0; i < fresh.length; i++) {
      const row = fresh[i]; const id = links.get(i); const d = id ? free.find((x) => x.id === id) : null;
      if (d) { await write(d, row, true); stats.linked++; continue; }
      if (!row.allowCreate) continue;
      const base = { ...row.create, [refCol]: row.key, snaps: { [source]: row.next } };
      const made = await createDeal(ctx, rosterId, base, source === "tracker" ? "sheet" : source, row.key);
      if (!made) continue;
      const extra = row.after?.(made, { created: true, firstLink: true }) || {};
      if (Object.keys(extra).length) await patchDeal(ctx, made, extra);
      deals.push(made); stats.created++;
      if (!opts.initial) await logEvent(ctx, { source: "sheet", ref: `${source}:new:${made.id}`, kind: "created", deal: made, summary: `Added from ${LABEL[source]}` });
    }
  }

  // rows that left the sheet: a deal that only ever came from this sheet goes with them; anything else just loses the link
  if (opts.allKeys) for (const d of [...deals]) {
    if (!d[refCol] || (opts.staleFor && !opts.staleFor(d)) || opts.allKeys.has(k2(d.roster_creator_id, d[refCol]!))) continue;
    const others = (["tracker_ref", "bookings_ref", "ledger_ref"] as RefCol[]).filter((c) => c !== refCol && d[c]).length;
    const mine = d.source === (source === "tracker" ? "sheet" : source);
    if (mine && !others && !d.thread_id) {
      const { error } = await ctx.sb.from("projects").delete().eq("id", d.id);
      if (!error) { deals.splice(deals.indexOf(d), 1); stats.removed++; }
    } else {
      const snaps = { ...(d.snaps || {}) }; delete snaps[source];
      await patchDeal(ctx, d, { [refCol]: null, snaps });
    }
  }
  return stats;
}

// ── each creator's project tracker ────────────────────────────────────────
async function syncTrackers(ctx: Ctx, deals: Deal[], token: string) {
  let total = 0; const hourAgo = Date.now() - 55 * 60e3;
  for (const r of ctx.roster) {
    if (!r.project_sheet_id) continue;
    if (r.project_sheet_synced_at && new Date(r.project_sheet_synced_at).getTime() > hourAgo) continue;
    const note = (n: string) => ctx.sb.from("roster_creators").update({ project_sheet_note: n, project_sheet_synced_at: new Date().toISOString() }).eq("id", r.id);
    const tabs = await sheetTabs(token, r.project_sheet_id);
    if (!tabs?.length) { await note("Could not open the sheet; check the link and that the owner's Google connection can read it"); continue; }
    const values = await sheetValues(token, r.project_sheet_id, tabs[0]);
    const parsed = values ? parseProjectTracker(values, ctx.today) : [];
    if (!parsed.length) { await note("Sheet is empty"); continue; }
    const linkedBefore = deals.filter((d) => d.roster_creator_id === r.id && d.tracker_ref).length;
    const rows: SourceRow[] = parsed.map((t) => {
      const next = { brand: t.brand, title: t.title, deliverables: t.deliverables, status: t.status, due_at: t.due_at, go_live_at: t.go_live_at, fee: t.fee, brand_rate: t.brand_rate, notes: t.notes, project_month: t.projectMonth };
      const cad = /\(\s*cad\s*\)/i.test(t.brand);      // "Knix (CAD)": this tracker has no currency column, so the brand cell is where it gets said
      return {
        key: t.key, rosterId: r.id, facet: { brand: t.brand, month: t.projectMonth, amount: t.brand_rate }, next, fill: ["brand", "project_month", "brand_rate"], allowCreate: true,
        create: { ...next, visible: true, ...(cad ? { currency: "CAD" } : {}), commission: t.brand_rate != null && t.fee != null && t.brand_rate >= t.fee ? +(t.brand_rate - t.fee).toFixed(2) : null },
        after: (d, s) => ({
          // only while the deal's amount is this tracker's own number, and the payment tracker (which has a currency column) hasn't spoken
          ...(cad && d.currency !== "CAD" && !d.ledger_ref && (d.brand_rate == null || Number(d.brand_rate) === Number(t.brand_rate)) ? { currency: "CAD" } : {}),
          // once it's in the creator's own tracker it belongs in their portal too
          ...(s.firstLink && !s.created && !d.visible && !["negotiating", "lost", "cancelled"].includes(d.status) ? { visible: true } : {}),
          ...(d.status === "paid" && !d.paid_at ? { paid_at: s.created ? d.due_at || ctx.today : ctx.today } : {}),
          ...(d.status === "invoiced" && !d.invoice_sent_at ? { invoice_sent_at: s.created ? d.due_at || ctx.today : ctx.today } : {}),
        }),
      };
    });
    // a short read (half the rows gone) is a hiccup, not a clean-out: sync what's there, delete nothing
    const healthy = parsed.length >= Math.max(1, Math.floor(linkedBefore * 0.5));
    const st = await syncSource(ctx, deals, "tracker", "tracker_ref", rows, { initial: !r.project_sheet_synced_at || !ctx.settings.sheets_synced_at, allKeys: healthy ? new Set(parsed.map((t) => k2(r.id, t.key))) : null, staleFor: (d) => d.roster_creator_id === r.id });
    total += parsed.length;
    await note(`${parsed.length} projects synced ${new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: ctx.tz })}${st.removed ? `, ${st.removed} removed` : ""}`);
  }
  return total;
}

// ── Brand Deal Tracker ────────────────────────────────────────────────────
async function syncBookings(ctx: Ctx, deals: Deal[], token: string, unmatched: Set<string>) {
  const id = ctx.settings.bookings_sheet_id; if (!id) return null;
  const tabs = await sheetTabs(token, id); if (!tabs?.length) return { error: "Could not open the Brand Deal Tracker" };
  const values = await sheetValues(token, id, tabs[0]); if (!values) return { error: "Could not read the Brand Deal Tracker" };
  const parsed = parseBookings(values, ctx.today);
  const initial = !ctx.settings.bookings_synced_at;
  const cutoff = addDays(ctx.today, -160).slice(0, 7) + "-01";
  const own = await threadOwners(ctx);      // only recent bookings can start a new deal; older ones just link
  const cr = ctx.commissionRate;
  const rows: SourceRow[] = []; const allKeys = new Set<string>();
  // column K's name, matched to a teammate by first name
  const firstOf = (t: Ctx["team"][number]) => (t.name || t.email.split("@")[0]).trim().split(/\s+/)[0].toLowerCase();
  const creditTo = (name: string | null) => (name ? ctx.team.find((t) => firstOf(t) === name.toLowerCase())?.id || null : null);
  for (const b of parsed) {
    const who = matchCreator(b.creatorName, ctx.roster);
    if (!who) { unmatched.add(b.creatorName); continue; }
    allKeys.add(k2(who.id, b.key));
    const commission = b.commission != null && b.rate != null && b.commission <= b.rate * 0.5 ? b.commission : b.rate != null ? +(b.rate * cr).toFixed(2) : null;
    const next = { brand_rate: b.rate, currency: b.currency, booked_month: b.bookedMonth, commission, project_month: b.projectMonth };
    // column K names who booked it; with K blank, whoever is working the brand's email thread gets the credit
    const owner = creditTo(b.credit) || own.byKey.get(`${who.id}|${crmKey(b.brand)}`) || null;
    rows.push({
      key: b.key, rosterId: who.id, facet: { brand: b.brand, month: b.projectMonth, amount: b.rate, booked: b.bookedMonth }, next, fill: ["brand_rate", "currency", "commission", "project_month"], allowCreate: b.bookedMonth >= cutoff && !b.cancelled,
      // a deal that exists only in the team's own trackers stays out of the creator's portal until their project tracker has it
      create: { brand: b.brand, title: b.projectMonth ? `${monthLabel(b.projectMonth, true)} ${b.projectMonth.slice(0, 4)}` : b.monthText || null, status: "confirmed", visible: false, ...next, fee: b.rate != null && commission != null ? +(b.rate - commission).toFixed(2) : null, ...(owner ? { owner_id: owner } : {}) },
      // filing a deal under a bookings banner is the team saying it's booked. The day it was booked is the day the
      // contract was signed, which the contract reader fills in; the tracker has no date to give.
      // column K gives the credit to whoever booked it; a cancelled note takes the deal off the books
      after: (d, s) => ({
        ...(s.firstLink && dealStage(d) === "negotiating" && !b.cancelled ? { status: "confirmed", visible: true } : {}),
        ...((() => { const c = creditTo(b.credit) || own.byDeal.get(d.id) || owner; return c && d.owner_id !== c ? { owner_id: c } : {}; })()),
        ...(b.cancelled && d.status !== "lost" ? { status: "lost", lost_reason: "Cancelled in the Brand Deal Tracker" } : {}),
      }),
    });
  }
  const st = await syncSource(ctx, deals, "bookings", "bookings_ref", rows, { initial, allKeys: parsed.length ? allKeys : null });
  return { rows: parsed.length, ...st };
}

// ── Invoice + Payment Tracker ─────────────────────────────────────────────
async function syncLedger(ctx: Ctx, deals: Deal[], token: string, unmatched: Set<string>) {
  const id = ctx.settings.ledger_sheet_id; if (!id) return null;
  const tabs = await sheetTabs(token, id); if (!tabs?.length) return { error: "Could not open the Invoice + Payment Tracker" };
  const year = Number(ctx.today.slice(0, 4)), month = Number(ctx.today.slice(5, 7));
  const want = tabs.filter((t) => { const y = Number(t.match(/\b(20\d{2})\b/)?.[1]); return y === year || y === year + 1 || (y === year - 1 && month <= 2); });
  const initial = !ctx.settings.ledger_synced_at; const cr = ctx.commissionRate;
  const rows: SourceRow[] = []; const allKeys = new Set<string>(); let read = 0; const years = new Set<number>();
  for (const tab of want) {
    const values = await sheetValues(token, id, tab); if (!values) return { error: `Could not read the "${tab}" tab of the Invoice + Payment Tracker` };
    const tabYear = Number(tab.match(/\b(20\d{2})\b/)![1]); years.add(tabYear);
    for (const l of parseLedger(values, tabYear)) {
      read++;
      const who = matchCreator(l.creatorName, ctx.roster);
      if (!who) { unmatched.add(l.creatorName); continue; }
      allKeys.add(k2(who.id, l.key));
      const stage = ledgerStage(l.statusRaw);
      const next = { brand_rate: l.rate, currency: l.currency, net_terms: l.netTerms, payment_due_at: l.expectedPayment, brand_paid_at: l.actualPayment, ledger_status: l.statusRaw || null, commission: l.houseEarnings, fee: l.creatorEarnings, project_month: l.projectMonth };
      const commission = l.houseEarnings ?? (l.rate != null ? +(l.rate * cr).toFixed(2) : null);
      // what the payment tracker's status means for a deal no project tracker speaks for
      const status = stage === "paid_out" ? "paid" : stage === "paid" || stage === "invoiced" ? "invoiced" : stage === "lost" ? "cancelled" : "confirmed";
      rows.push({
        key: l.key, rosterId: who.id, facet: { brand: l.brand, month: l.projectMonth, amount: l.rate }, next, fill: ["project_month"], allowCreate: true,
        // the creator's own tracker says what their cut is; the payment tracker only fills it in when nothing else has
        skip: (d) => (d.tracker_ref ? ["fee"] : []),
        create: { brand: l.brand, title: l.projectMonth ? `${monthLabel(l.projectMonth, true)} ${l.projectMonth.slice(0, 4)}` : l.monthText || null, status, visible: false, ...next, commission, fee: l.creatorEarnings ?? (l.rate != null && commission != null ? +(l.rate - commission).toFixed(2) : null) },
        after: (d) => ({
          ...(!d.tracker_ref && STATUS_RANK.indexOf(status) > STATUS_RANK.indexOf(d.status) && !["lost", "cancelled"].includes(d.status) ? { status } : {}),
          ...(stage === "paid_out" && !d.paid_at ? { paid_at: l.actualPayment || l.expectedPayment || ctx.today } : {}),
          ...(stage && stage !== "lost" && !d.invoice_sent_at && l.expectedPayment && l.netTerms ? { invoice_sent_at: addDays(l.expectedPayment, -l.netTerms) } : {}),
        }),
      });
    }
  }
  const st = await syncSource(ctx, deals, "ledger", "ledger_ref", rows, { initial, allKeys: read ? allKeys : null, staleFor: (d) => years.has(Number(String(d.ledger_ref).split(":")[1])) });
  return { rows: read, ...st };
}

// ── what creators see ─────────────────────────────────────────────────────
// The creator portal lists every deal marked visible. Deals read out of the team's own trackers (bookings,
// payments) were visible at first, so a creator's project list grew rows their own tracker doesn't have, and
// where the payment tracker carried a different cut it replaced the one from their tracker. This puts both
// back, once: agency-side deals are hidden until the creator's tracker has them, and the cut is the tracker's.
async function restorePortalView(ctx: Ctx, deals: Deal[]): Promise<void> {
  if (Number(ctx.settings.portal_rev || 0) >= 2) return;
  // a cut someone typed into the app is theirs; only values the trackers put there are put back
  const { data: edits, error } = await ctx.sb.from("crm_events").select("project_id").eq("org_id", ctx.orgId).eq("source", "manual").limit(5000);
  if (error) { log("portal restore skipped", error.message); return; }
  const byHand = new Set((edits || []).map((e) => e.project_id));
  let hidden = 0, cuts = 0;
  for (const d of deals) {
    const patch: Record<string, unknown> = {};
    if (!d.tracker_ref && (d.source === "ledger" || d.source === "bookings") && d.visible) patch.visible = false;
    const snap = d.snaps?.tracker;
    if (d.tracker_ref && snap && !byHand.has(d.id)) { const theirs = snap.fee == null || snap.fee === "" ? null : Number(snap.fee); if (theirs !== d.fee) patch.fee = theirs; }
    if (!Object.keys(patch).length) continue;
    if (await patchDeal(ctx, d, patch)) { if ("visible" in patch) hidden++; if ("fee" in patch) cuts++; }
  }
  await saveSettings(ctx, { portal_rev: 2 });
  log("portal view restored", JSON.stringify({ hidden, cuts }));
}

// ── the same deal, entered twice ──────────────────────────────────────────
// A tracker row links to a deal the first time it's read. A pair that didn't match then (the brand written two
// ways, USD in one tracker and CAD in the other, the work slipping a month) stays two deals: one stuck in Booked,
// its twin already paid. This pass looks at those pairs again: a deal that came from one tracker alone, and that
// nobody has changed by hand, folds into the deal the other trackers describe. Every fold is written to the kept
// deal's history. crm.reconcile = "report" only logs what it would do; "off" skips the pass.
const REFS: [RefCol, Source][] = [["tracker_ref", "tracker"], ["bookings_ref", "bookings"], ["ledger_ref", "ledger"]];
const FILL = ["deliverables", "usage", "notes", "due_at", "go_live_at", "live_at", "live_url", "brand_rate", "fee", "commission", "net_terms", "invoice_sent_at", "payment_due_at", "brand_paid_at", "paid_at", "booked_month", "project_month", "ledger_status", "contact_email", "contact_name", "title"] as const;
const STATUS_RANK = ["negotiating", "confirmed", "in_production", "delivered", "invoiced", "paid"];
const RECONCILE_DEFAULT: "apply" | "report" | "off" = "apply";
const RECONCILE_MAX = 40;

export async function reconcileDeals(ctx: Ctx, deals: Deal[]): Promise<number> {
  const mode = (ctx.settings.reconcile as string) || RECONCILE_DEFAULT;
  if (mode === "off") return 0;
  const refsOf = (d: Deal) => REFS.filter(([c]) => d[c]);
  const sourceOf = (d: Deal): Source | null => { const r = refsOf(d); return r.length === 1 ? r[0][1] : null; };
  const lone = new Set(deals.filter((d) => { const src = sourceOf(d); return !!src && !offBooks(d) && !d.thread_id && d.source === (src === "tracker" ? "sheet" : src); }));
  if (!lone.size) return 0;
  // anything someone has changed by hand is theirs to merge, from the deal's own page
  const ids = [...lone].map((d) => d.id);
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await ctx.sb.from("crm_events").select("project_id").eq("org_id", ctx.orgId).eq("source", "manual").in("project_id", ids.slice(i, i + 150));
    if (error) { log("reconcile skipped", error.message); return 0; }
    for (const e of data || []) { const d = deals.find((x) => x.id === e.project_id); if (d) lone.delete(d); }
  }
  // which of two is kept: the one further along, then the one with real money on it (ledger, then tracker), then the older
  const weight = (d: Deal) => STAGES.indexOf(dealStage(d)) * 10 + ({ ledger: 3, tracker: 2, bookings: 1 }[sourceOf(d) || "bookings"] || 0);
  const pairs: { dup: Deal; keep: Deal; s: number }[] = [];
  for (const dup of lone) {
    const [col] = refsOf(dup)[0];
    for (const keep of deals) {
      if (keep === dup || keep.roster_creator_id !== dup.roster_creator_id || keep[col] || offBooks(keep)) continue;
      if (lone.has(keep) && (weight(keep) < weight(dup) || (weight(keep) === weight(dup) && keep.created_at > dup.created_at))) continue;
      const s = facetScore(facetOf(dup), facetOf(keep));
      if (s >= 0.72) pairs.push({ dup, keep, s });
    }
  }
  if (!pairs.length) return 0;
  pairs.sort((a, b) => b.s - a.s);
  const done = new Set<string>(); let n = 0;                      // deals already folded away, or already used as the kept side
  const tell = (d: Deal) => `"${d.brand}" ${d.project_month ? monthLabel(d.project_month) : d.booked_month ? `booked ${monthLabel(d.booked_month)}` : "no month"} ${money(d.brand_rate, d.currency || "USD") || "no amount"} [${refsOf(d).map(([, x]) => x).join("+") || "no tracker"}, ${dealStage(d)}]`;
  for (const { dup, keep, s } of pairs) {
    if (n >= RECONCILE_MAX) break;
    if (done.has(dup.id) || done.has(keep.id)) continue;
    const [col, src] = refsOf(dup)[0];
    if (keep[col]) continue;
    done.add(dup.id); done.add(keep.id);
    if (mode !== "apply") { log("same deal?", `${tell(dup)} -> ${tell(keep)} ${s} (${ctx.rosterById.get(dup.roster_creator_id)?.name || ""})`); n++; continue; }
    const move: Record<string, unknown> = { [col]: dup[col] };
    const snaps = { ...(keep.snaps || {}) }; if (dup.snaps?.[src]) snaps[src] = dup.snaps[src];
    for (const k of FILL) if ((keep[k] == null || keep[k] === "") && dup[k] != null && dup[k] !== "") move[k] = dup[k];
    // the creator's cut is whatever their own project tracker says, blank included: it's the number they see in their portal
    if (src === "tracker") move.fee = dup.fee; else if (keep.tracker_ref) delete move.fee;
    if (dup.booked_at && (!keep.booked_at || dup.booked_at < keep.booked_at)) move.booked_at = dup.booked_at;
    if (STATUS_RANK.indexOf(dup.status) > STATUS_RANK.indexOf(keep.status)) move.status = dup.status;
    if (dup.visible && !keep.visible) move.visible = true;      // if the creator could see either one, they still can
    // which month the work belongs to: the creator's own tracker knows best, then the payment tracker, then what was planned at booking
    const says = (d: Deal) => (d.tracker_ref ? 3 : d.ledger_ref ? 2 : d.bookings_ref ? 1 : 0);
    if (dup.project_month && keep.project_month && dup.project_month !== keep.project_month && says(dup) > says(keep)) {
      move.project_month = dup.project_month;
      if (dup.title && (!keep.title || /^[A-Z][a-z]+ 20\d\d$/.test(keep.title))) move.title = dup.title;
    }
    const was = tell(dup);
    // each tracker row belongs to one deal: let go of the link, hand it over, then drop the duplicate
    const { error: e1 } = await ctx.sb.from("projects").update({ [col]: null }).eq("id", dup.id);
    if (e1) { log("merge failed", dup.brand, e1.message); continue; }
    if (!(await patchDeal(ctx, keep, { ...move, snaps }))) { await ctx.sb.from("projects").update({ [col]: dup[col] }).eq("id", dup.id); continue; }
    await Promise.all([
      ctx.sb.from("crm_events").update({ project_id: keep.id }).eq("project_id", dup.id),
      ctx.sb.from("crm_calls").update({ project_id: keep.id }).eq("project_id", dup.id),
      ctx.sb.from("crm_threads").update({ project_id: keep.id }).eq("project_id", dup.id),
    ]);
    const { error: e3 } = await ctx.sb.from("projects").delete().eq("id", dup.id);
    if (e3) { log("merge left a duplicate", dup.brand, e3.message); continue; }
    deals.splice(deals.indexOf(dup), 1);
    await logEvent(ctx, { source: "system", ref: `merge:${dup.id}`, kind: "edit", deal: keep, summary: `Matched with "${dup.brand}" in ${LABEL[src]}: the same deal, written two ways`, payload: { merged: { id: dup.id, brand: dup.brand, rate: dup.brand_rate, currency: dup.currency, month: dup.project_month, source: src }, score: s } });
    log("merged", `${was} -> ${tell(keep)} ${s}`);
    n++;
  }
  return mode === "apply" ? n : 0;
}

/** One pass over all three trackers. Safe to run as often as you like; each sheet is read once per pass. */
export async function syncCrmSheets(ctx: Ctx, deals: Deal[]): Promise<boolean> {
  const g = await googleToken(ctx.sb, ctx.mailboxUserId);
  if (!g) { await saveSettings(ctx, { sheets_note: "Google connection missing or expired. Reconnect Gmail in Settings.", sheets_checked_at: new Date().toISOString() }); return false; }
  const unmatched = new Set<string>();
  try { await restorePortalView(ctx, deals); } catch (e: any) { log("portal restore failed", String(e?.message || e).slice(0, 200)); }
  const trackers = await syncTrackers(ctx, deals, g.token);
  const ledger = await syncLedger(ctx, deals, g.token, unmatched);
  const bookings = await syncBookings(ctx, deals, g.token, unmatched);
  const err = (ledger as any)?.error || (bookings as any)?.error || null;
  const now = new Date().toISOString();
  const ignored = new Set<string>(ctx.settings.sheets_ignored || []);
  await saveSettings(ctx, {
    sheets_checked_at: now, sheets_note: err, sheets_unmatched: [...unmatched].filter((n) => !ignored.has(n)).slice(0, 20),
    ...(ledger && !(ledger as any).error ? { ledger_synced_at: now } : {}), ...(bookings && !(bookings as any).error ? { bookings_synced_at: now } : {}), ...(!err ? { sheets_synced_at: now } : {}),
  });
  let merged = 0;
  if (!err) { try { merged = await reconcileDeals(ctx, deals); } catch (e: any) { log("reconcile failed", String(e?.message || e).slice(0, 200)); } }
  log("sheets", JSON.stringify({ trackers, ledger, bookings, ...(merged ? { merged } : {}), unmatched: [...unmatched] }));
  return !err;
}
