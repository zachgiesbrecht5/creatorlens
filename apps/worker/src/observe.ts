// Worker-side observability: heartbeat every tick, alerts on failures (table +
// optional Slack/Discord webhook via ALERT_WEBHOOK_URL), and a nightly snapshot
// of row counts plus a JSON export of the core tables to the `backups` bucket.
import type { SupabaseClient } from "@supabase/supabase-js";
import { spentToday, DAILY_BUDGET } from "./spend";
import { keepWatch, keepRoster } from "./watch";
import { discover } from "./discover";
import { brandWatch } from "./brandwatch";
import { writeWeeklyPulses } from "./pulse";
import { houseIgToken } from "./neighborhood";
import { findHiring } from "./hiring";
import { autoBrandScans } from "./brandscan";
import { morningDrops } from "./drops";
import { findSignals, matchSignals } from "./signals";
import { writeCreatorUpdates } from "./updates";
import { backupAll } from "./backup";

const log = (...a: unknown[]) => console.log(new Date().toISOString(), "[observe]", ...a);

export async function heartbeat(sb: SupabaseClient, detail: Record<string, unknown> = {}) {
  try { detail = { ...detail, model_spend_today_usd: await spentToday(sb), model_daily_budget_usd: DAILY_BUDGET }; } catch { /* best effort */ }
  await sb.from("heartbeats").upsert({ source: "worker", last_seen: new Date().toISOString(), detail }, { onConflict: "source" });
}

export async function alert(sb: SupabaseClient, message: string, detail: Record<string, unknown> = {}) {
  log("ALERT", message, JSON.stringify(detail).slice(0, 300));
  try { await sb.from("alerts").insert({ source: "worker", message, detail }); } catch { /* never throw from alerting */ }
  const url = process.env.ALERT_WEBHOOK_URL;
  if (url) fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `Sponsorprint worker: ${message}`, content: `Sponsorprint worker: ${message}` }) }).catch(() => {});
}

const said = new Map<string, number>();
/** For trouble that repeats on every scan: one alert, then quiet for twelve hours. */
export async function alertOnce(sb: SupabaseClient, message: string, detail: Record<string, unknown> = {}) {
  if (Date.now() - (said.get(message) || 0) < 12 * 3600e3) { log(message, JSON.stringify(detail).slice(0, 200)); return; }
  said.set(message, Date.now()); await alert(sb, message, detail);
}

const CORE = ["creators", "brands", "partnerships", "contacts", "roster_creators", "profiles", "outreach_log", "drafts"] as const;

/** Writes the backup and what became of it. The result is a stored fact: "no alert" is not proof that a backup exists. */
async function saveBackup(sb: SupabaseClient, day: string) {
  const mark = (detail: Record<string, unknown>) => sb.from("heartbeats").upsert({ source: "backup", last_seen: new Date().toISOString(), detail: { day, ...detail } }, { onConflict: "source" }).then(() => {}, () => {});
  const { data: before } = await sb.from("heartbeats").select("detail").eq("source", "backup").maybeSingle();
  const tries = (before?.detail as any)?.day === day ? Number((before?.detail as any)?.tries || 0) + 1 : 1;
  await mark({ state: "running", tries });
  const { manifest, failed } = await backupAll(sb, day);
  for (const t of failed) await alert(sb, `backup upload failed: ${t.table}`, { error: t.error, rows_saved: t.rows, rows_expected: t.expected });
  await mark({ state: "done", tries, saved: manifest.filter((t) => !t.error).map((t) => t.table), failed: failed.map((t) => t.table), rows: manifest.reduce((n, t) => n + t.rows, 0) });
  log("backup", manifest.map((t) => `${t.table} ${t.rows}/${t.expected ?? "?"} in ${t.parts.length}`).join(", "));
}
/** The worker restarted while tonight's backup was being written. Tried again once, not for ever: a backup that keeps killing the worker must not. */
async function backupInterrupted(sb: SupabaseClient, day: string): Promise<boolean> {
  const { data } = await sb.from("heartbeats").select("detail").eq("source", "backup").maybeSingle(); const d = data?.detail as any;
  return d?.day === day && d?.state === "running" && Number(d?.tries || 0) < 2;
}

/** Once per UTC day: row counts into `snapshots`, JSON export into storage, alert if anything shrank >20%. */
export async function nightly(sb: SupabaseClient) {
  const day = new Date().toISOString().slice(0, 10);
  const { data: done } = await sb.from("snapshots").select("day").eq("day", day).maybeSingle();
  if (done) { if (await backupInterrupted(sb, day)) await saveBackup(sb, day); return false; }
  const counts: Record<string, number> = {};
  for (const t of CORE) { const { count } = await sb.from(t).select("*", { count: "exact", head: true }); counts[t] = count || 0; }
  const { data: prev } = await sb.from("snapshots").select("counts").order("day", { ascending: false }).limit(1).maybeSingle();
  const drops: string[] = [];
  for (const t of CORE) { const was = Number(prev?.counts?.[t] || 0); if (was >= 20 && counts[t] < was * 0.8) drops.push(`${t} ${was} -> ${counts[t]}`); }
  if (drops.length) await alert(sb, "table shrank overnight", { drops });
  await sb.from("snapshots").insert({ day, counts });
  await sb.rpc("prune_pageviews").then(() => {}, () => {});
  await saveBackup(sb, day);
  log("nightly snapshot", JSON.stringify(counts));
  try { await keepRoster(sb); } catch (e: any) { await alert(sb, "roster re-print failed", { error: String(e?.message || e).slice(0, 300) }); }
  try { await keepWatch(sb); } catch (e: any) { await alert(sb, "watchlist keeper failed", { error: String(e?.message || e).slice(0, 300) }); }
  try { await discover(sb); } catch (e: any) { await alert(sb, "discover failed", { error: String(e?.message || e).slice(0, 300) }); }
  try { await autoBrandScans(sb); } catch (e: any) { await alert(sb, "auto brand scans failed", { error: String(e?.message || e).slice(0, 300) }); }
  try { await morningDrops(sb); } catch (e: any) { await alert(sb, "morning drops failed", { error: String(e?.message || e).slice(0, 300) }); }
  // weekly on Mondays: hiring signals; monthly on the 1st: creator updates
  if (new Date().getUTCDay() === 2) { try { await findSignals(sb); } catch (e: any) { await alert(sb, "signals agent failed", { error: String(e?.message || e).slice(0, 300) }); } }
  else { try { await matchSignals(sb); } catch { /* daily re-match for new roster rows */ } }
  if (new Date().getUTCDay() === 1) { try { await findHiring(sb); } catch (e: any) { await alert(sb, "hiring agent failed", { error: String(e?.message || e).slice(0, 300) }); } }
  // weekly pulse drafts (Mondays)
  if (new Date().getUTCDay() === 1) { try { await writeWeeklyPulses(sb); } catch (e: any) { await alert(sb, "weekly pulse failed", { error: String(e?.message || e).slice(0, 300) }); } }
  // brand watch: the first batch runs nightly; hourly batches in the worker tick finish the week's list
  try { await brandWatch(sb, () => houseIgToken(sb)); } catch (e: any) { await alert(sb, "brand watch failed", { error: String(e?.message || e).slice(0, 300) }); }
  if (new Date().getUTCDate() === 1) { try { await writeCreatorUpdates(sb); } catch (e: any) { await alert(sb, "creator updates failed", { error: String(e?.message || e).slice(0, 300) }); } }
  return true;
}
