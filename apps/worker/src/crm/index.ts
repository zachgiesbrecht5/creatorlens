// The CRM pass: trackers, mailbox, live posts, the revenue queue, nudges, in that order, each on its own clock.
// One worker holds a short lease while it runs, so a second replica never reads the same mail.
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCtx, loadDeals, saveSettings, log, type Ctx } from "./store";
import { syncCrmSheets } from "./sheets";
import { readMailbox, tidyThreads } from "./mail";
import { readContracts } from "./contracts";
import { settlePending } from "./settle";
import { refreshFx } from "./fx";
import { detectLive } from "./live";
import { syncNudges } from "./nudges";
import { syncPlays, foldInboxTwins } from "./plays";
import { syncDrafts, syncAddresses } from "./drafts";

const EVERY = { sheets: 20 * 60e3, mail: 5 * 60e3, live: 60 * 60e3, nudges: 15 * 60e3, plays: 30 * 60e3, drafts: 60 * 60e3 };
const last = { sheets: 0, mail: 0, live: 0, nudges: 0, plays: 0, drafts: 0 };
const ME = `${process.env.RAILWAY_REPLICA_ID || process.env.HOSTNAME || "worker"}-${Math.random().toString(36).slice(2, 6)}`;
let busy = false;

async function lease(ctx: Ctx, minutes: number): Promise<boolean> {
  const now = String(Date.now()).padStart(15, "0"), until = String(Date.now() + minutes * 60e3).padStart(15, "0");
  // one statement that touches only the lease keys, so nothing the app saved a moment ago is written over
  const viaFn = await ctx.sb.rpc("crm_lease", { p_org: ctx.orgId, p_by: ME, p_now: now, p_until: until });
  if (!viaFn.error && typeof viaFn.data === "boolean") { if (viaFn.data) ctx.settings = { ...ctx.settings, lease_until: until, lease_by: ME }; return viaFn.data; }
  const { data, error } = await ctx.sb.from("orgs").update({ crm: { ...ctx.settings, lease_until: until, lease_by: ME } }).eq("id", ctx.orgId).or(`crm->>lease_until.is.null,crm->>lease_until.lt.${now},crm->>lease_by.eq.${ME}`).select("id");
  if (error) { log("lease failed", error.message); return false; }
  if (data?.length) { ctx.settings = { ...ctx.settings, lease_until: until, lease_by: ME }; return true; }
  return false;
}

export async function runCrm(sb: SupabaseClient): Promise<void> {
  if (busy) return;
  const now = Date.now();
  const due = { sheets: now - last.sheets > EVERY.sheets, mail: now - last.mail > EVERY.mail, live: now - last.live > EVERY.live, nudges: now - last.nudges > EVERY.nudges, plays: now - last.plays > EVERY.plays, drafts: now - last.drafts > EVERY.drafts };
  if (!Object.values(due).some(Boolean)) return;
  busy = true;
  try {
    const ctx = await loadCtx(sb);
    if (!ctx || ctx.settings.paused) return;
    if (!(await lease(ctx, 12))) return;
    const deals = await loadDeals(ctx);
    let changed = false;
    await refreshFx(ctx);
    if (due.sheets) { last.sheets = now; try { changed = (await syncCrmSheets(ctx, deals)) || changed; } catch (e: any) { log("sheets failed", String(e?.message || e).slice(0, 200)); } }
    if (due.mail) {
      last.mail = now;
      try { await tidyThreads(ctx, deals); } catch (e: any) { log("thread tidy failed", String(e?.message || e).slice(0, 200)); }
      // a backlog (first run, or after downtime) is worked through a few windows at a time
      try { for (let i = 0; i < 6; i++) { const before = Number(ctx.settings.mail_cursor || 0); const n = await readMailbox(ctx, deals); changed = changed || n > 0; if (!n && Number(ctx.settings.mail_cursor || 0) === before) break; if (Date.now() - now > 8 * 60e3) break; } }
      catch (e: any) { log("mail failed", String(e?.message || e).slice(0, 200)); }
      // signed contracts are what book a deal. It runs after the main read (which files each thread under its creator),
      // and while it is catching up on older mail it takes a few windows per pass so Gmail's per-minute quota holds
      try { for (let i = 0; i < 3 && Date.now() - now < 6 * 60e3; i++) { const before = Number(ctx.settings.contracts_cursor || 0); changed = (await readContracts(ctx, deals)) > 0 || changed; if (Number(ctx.settings.contracts_cursor || 0) >= Date.now() - 2 * 864e5 || Number(ctx.settings.contracts_cursor || 0) === before) break; } }
      catch (e: any) { log("contracts failed", String(e?.message || e).slice(0, 200)); }
    }
    // inbox events that were waiting on a deal: land them now that the tracker or a later email has added it
    if (due.mail || due.sheets) { try { changed = (await settlePending(ctx, deals)) > 0 || changed; } catch (e: any) { log("settle failed", String(e?.message || e).slice(0, 200)); } }
    // the same deal opened twice, once from an email and once by a tracker
    if (due.sheets || due.mail) { try { changed = (await foldInboxTwins(ctx, deals)) > 0 || changed; } catch (e: any) { log("twins failed", String(e?.message || e).slice(0, 200)); } }
    if (due.live) { last.live = now; try { changed = (await detectLive(ctx, deals)) > 0 || changed; } catch (e: any) { log("live failed", String(e?.message || e).slice(0, 200)); } }
    // drafts are read a message at a time, so they keep their own slower clock; a big folder is finished over the next few passes
    if (due.drafts) { last.drafts = now; try { await syncAddresses(ctx); if ((await syncDrafts(ctx)) > 0) last.drafts = now - EVERY.drafts + 6 * 60e3; } catch (e: any) { log("drafts failed", String(e?.message || e).slice(0, 200)); } }
    if (due.plays) { last.plays = now; try { await syncPlays(ctx, deals); } catch (e: any) { log("plays failed", String(e?.message || e).slice(0, 200)); } }
    if (due.nudges || changed) { last.nudges = now; try { await syncNudges(ctx, deals); } catch (e: any) { log("nudges failed", String(e?.message || e).slice(0, 200)); } }
    await saveSettings(ctx, { lease_until: null, last_run_at: new Date().toISOString() });
  } catch (e: any) { log("pass failed", String(e?.message || e).slice(0, 200)); }
  finally { busy = false; }
}
