import { supabaseAdmin } from "@/lib/supabase";
import { healthFrom, type SourceItem } from "@/lib/source-state";

export type { SourceItem } from "@/lib/source-state";

/** Every source the index depends on, and whether it is really working. Reads only; safe to call on any house page. */
export async function sourceHealth(): Promise<{ items: SourceItem[]; broken: number; openAlerts: number }> {
  const admin = supabaseAdmin(), day = new Date().toISOString().slice(0, 10), since = (h: number) => new Date(Date.now() - h * 36e5).toISOString();
  const [{ data: conns }, { data: quota }, { data: spend }, { data: backups }, { count: openAlerts }, { data: beat }, { count: failed }, { data: orgs }, { data: saved }, { data: absent }, { data: watched }] = await Promise.all([
    admin.from("ig_connections").select("ig_username,healthy,cooldown_until,last_error,token_expires_at,api_host"),
    admin.from("house_quota").select("yt_units").eq("day", day).maybeSingle(),
    admin.from("model_spend").select("created_at").order("created_at", { ascending: false }).limit(1),
    admin.from("alerts").select("message,created_at").ilike("message", "backup % failed:%").gte("created_at", since(36)).order("created_at", { ascending: false }).limit(20),
    admin.from("alerts").select("id", { count: "exact", head: true }).eq("acked", false),
    admin.from("heartbeats").select("last_seen").eq("source", "worker").maybeSingle(),
    admin.from("scan_jobs").select("id", { count: "exact", head: true }).eq("status", "failed").gte("finished_at", since(24 * 7)),
    admin.from("orgs").select("crm").eq("is_house", true).limit(1),
    admin.from("heartbeats").select("last_seen,detail").eq("source", "backup").maybeSingle(),
    admin.from("scan_jobs").select("handle").eq("status", "failed").eq("source", "watchlist").like("error", "%sub=2207013%").gte("finished_at", since(24 * 30)).order("finished_at", { ascending: false }).limit(1000),
    admin.from("watchlist").select("handle").eq("platform", "instagram").limit(1000),
  ]);
  const watching = new Set((watched || []).map((w) => String(w.handle).replace(/^@/, "").toLowerCase()));
  const items = healthFrom({
    connections: conns || [], ytUsed: quota?.yt_units ?? 0, ytBudget: Number(process.env.YT_DAILY_BUDGET || 9000), lastModelCall: spend?.[0]?.created_at || null,
    failedBackups: [...new Set((backups || []).map((b) => String(b.message).replace(/^.*?:\s*/, "")))], backup: saved ? { at: saved.last_seen, state: (saved.detail as any)?.state, failed: (saved.detail as any)?.failed } : null, workerSeen: beat?.last_seen || null,
    failedScans7d: failed || 0, notFound: Object.entries((absent || []).reduce<Record<string, number>>((n, r) => ({ ...n, [String(r.handle).toLowerCase()]: (n[String(r.handle).toLowerCase()] || 0) + 1 }), {})).filter(([h, n]) => n >= 3 && watching.has(h)).map(([h]) => h), mailNote: ((orgs?.[0] as any)?.crm?.mail_note as string) || null,
  });
  return { items, broken: items.filter((i) => i.state === "broken").length, openAlerts: openAlerts || 0 };
}
