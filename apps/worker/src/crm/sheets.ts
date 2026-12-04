// The three trackers the team already keeps, read into one set of deals:
//   each creator's project tracker   -> content: deliverables, due and live dates, progress
//   the Brand Deal Tracker           -> bookings: what was booked, in which month, at what rate
//   the Invoice + Payment Tracker    -> money: terms, expected and actual payment, paid to creator
// A row links to the deal it describes (same creator, brand, month, compatible amount) or starts a new one.
// Each field is merged three ways against what that sheet said last time, so edits made in the app or
// by the inbox reader survive until someone changes that cell. Nothing is ever written back to a sheet.
import {
  parseBookings, parseLedger, parseProjectTracker, matchCreator, linkRows, mergeFromSource, ledgerStage, dealStage, offBooks, monthsIn, monthLabel, addDays,
  type Facet,
} from "@creatorlens/engine";
import { googleToken, sheetTabs, sheetValues } from "./google";
import { type Ctx, type Deal, patchDeal, createDeal, saveSettings, logEvent, log } from "./store";

type Source = "tracker" | "bookings" | "ledger";
type RefCol = "tracker_ref" | "bookings_ref" | "ledger_ref";
type SourceRow = {
  key: string; rosterId: string; facet: Facet; next: Record<string, unknown>; create: Record<string, unknown>; fill: string[]; allowCreate: boolean;
  /** extra fields to write, given the deal as it will be after the merge */
  after?: (d: Deal, state: { created: boolean; firstLink: boolean }) => Record<string, unknown>;
};
const LABEL: Record<Source, string> = { tracker: "the project tracker", bookings: "the Brand Deal Tracker", ledger: "the Invoice + Payment Tracker" };

function monthOf(d: Deal): string | null {
  const yr = d.title?.match(/\b(20\d{2})\b/)?.[1]; const m = monthsIn(d.title || "")[0];
  if (yr && m) return `${yr}-${String(m).padStart(2, "0")}-01`;
  const any = d.due_at || d.go_live_at;
  return any ? any.slice(0, 7) + "-01" : null;
}
const facetOf = (d: Deal) => ({ id: d.id, brand: d.brand, month: d.project_month || monthOf(d), amount: d.brand_rate });
const k2 = (rosterId: string, key: string) => `${rosterId}|${key}`;

async function syncSource(ctx: Ctx, deals: Deal[], source: Source, refCol: RefCol, rows: SourceRow[], opts: { initial: boolean; allKeys: Set<string> | null; staleFor?: (d: Deal) => boolean }) {
  const stats = { updated: 0, linked: 0, created: 0, removed: 0 };
  const byKey = new Map<string, Deal>(); for (const d of deals) if (d[refCol]) byKey.set(k2(d.roster_creator_id, d[refCol]!), d);

  const write = async (d: Deal, row: SourceRow, firstLink: boolean) => {
    const prev = (d.snaps?.[source] as Record<string, unknown> | undefined) || null;
    const patch = mergeFromSource(prev, row.next, d as unknown as Record<string, unknown>, row.fill);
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
      return {
        key: t.key, rosterId: r.id, facet: { brand: t.brand, month: t.projectMonth, amount: t.brand_rate }, next, fill: ["brand", "project_month", "fee", "brand_rate"], allowCreate: true,
        create: { ...next, visible: true, commission: t.brand_rate != null && t.fee != null && t.brand_rate >= t.fee ? +(t.brand_rate - t.fee).toFixed(2) : null },
        after: (d, s) => ({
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
  const cutoff = addDays(ctx.today, -160).slice(0, 7) + "-01";      // only recent bookings can start a new deal; older ones just link
  const now = new Date().toISOString(); const cr = ctx.commissionRate;
  const recent = addDays(ctx.today, -35).slice(0, 7) + "-01";      // a row filed under this month's or last month's banner is a fresh booking
  const rows: SourceRow[] = []; const allKeys = new Set<string>();
  for (const b of parsed) {
    const who = matchCreator(b.creatorName, ctx.roster);
    if (!who) { unmatched.add(b.creatorName); continue; }
    allKeys.add(k2(who.id, b.key));
    const commission = b.commission != null && b.rate != null && b.commission <= b.rate * 0.5 ? b.commission : b.rate != null ? +(b.rate * cr).toFixed(2) : null;
    const next = { brand_rate: b.rate, currency: b.currency, booked_month: b.bookedMonth, commission, project_month: b.projectMonth };
    rows.push({
      key: b.key, rosterId: who.id, facet: { brand: b.brand, month: b.projectMonth, amount: b.rate }, next, fill: ["brand_rate", "currency", "commission", "project_month"], allowCreate: b.bookedMonth >= cutoff,
      create: { brand: b.brand, title: b.projectMonth ? `${monthLabel(b.projectMonth, true)} ${b.projectMonth.slice(0, 4)}` : b.monthText || null, status: "confirmed", visible: true, ...next, fee: b.rate != null && commission != null ? +(b.rate - commission).toFixed(2) : null, booked_at: !initial && b.bookedMonth >= recent ? now : null },
      // logging a deal under a bookings banner is the team saying it's booked
      after: (d, s) => ({
        ...(s.firstLink && dealStage(d) === "negotiating" ? { status: "confirmed", visible: true } : {}),
        ...(s.firstLink && !s.created && !initial && !d.booked_at && b.bookedMonth >= recent ? { booked_at: now } : {}),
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
      rows.push({
        key: l.key, rosterId: who.id, facet: { brand: l.brand, month: l.projectMonth, amount: l.rate }, next, fill: ["project_month"], allowCreate: true,
        create: { brand: l.brand, title: l.projectMonth ? `${monthLabel(l.projectMonth, true)} ${l.projectMonth.slice(0, 4)}` : l.monthText || null, status: "confirmed", visible: true, ...next, commission, fee: l.creatorEarnings ?? (l.rate != null && commission != null ? +(l.rate - commission).toFixed(2) : null) },
        after: (d) => ({
          ...(stage === "paid_out" && !d.paid_at ? { paid_at: l.actualPayment || l.expectedPayment || ctx.today } : {}),
          ...(stage && stage !== "lost" && !d.invoice_sent_at && l.expectedPayment && l.netTerms ? { invoice_sent_at: addDays(l.expectedPayment, -l.netTerms) } : {}),
        }),
      });
    }
  }
  const st = await syncSource(ctx, deals, "ledger", "ledger_ref", rows, { initial, allKeys: read ? allKeys : null, staleFor: (d) => years.has(Number(String(d.ledger_ref).split(":")[1])) });
  return { rows: read, ...st };
}

/** One pass over all three trackers. Safe to run as often as you like; each sheet is read once per pass. */
export async function syncCrmSheets(ctx: Ctx, deals: Deal[]): Promise<boolean> {
  const g = await googleToken(ctx.sb, ctx.mailboxUserId);
  if (!g) { await saveSettings(ctx, { sheets_note: "Google connection missing or expired. Reconnect Gmail in Settings.", sheets_checked_at: new Date().toISOString() }); return false; }
  const unmatched = new Set<string>();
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
  log("sheets", JSON.stringify({ trackers, ledger, bookings, unmatched: [...unmatched] }));
  return !err;
}
