import { coverageFromJob, coverageLine, type Coverage, type CoverageLine } from "@creatorlens/engine";
import { supabaseAdmin } from "@/lib/supabase";

export { readFrom, reaches, readPhrase } from "@/lib/coverage-text";

export interface PrintCoverage {
  coverage: Coverage | null;
  /** The one sentence every screen uses about what this print read. */
  line: CoverageLine;
  /** When the newest re-read failed after the reading shown here. */
  failedAt: string | null;
  /** Posts that say they are paid but never name the brand. Real deals the list cannot show. */
  unnamed: number;
}

/** What a print is based on. Works before and after migration 0078: without it, the last finished job says how much was read. */
export async function printCoverage(creator: { id: string; platform: string; handle: string; external_id?: string | null }): Promise<PrintCoverage> {
  const admin = supabaseAdmin();
  const ids = [...new Set([creator.handle, creator.handle.toLowerCase(), creator.external_id].filter(Boolean) as string[])];
  const [{ data: row }, { data: done }, { data: failed }, { data: unnamed }] = await Promise.all([
    admin.from("creators").select("coverage").eq("id", creator.id).maybeSingle(),                    // null when the column is not there yet
    admin.from("scan_jobs").select("platform,items_checked,source,finished_at").eq("creator_id", creator.id).eq("status", "done").not("items_checked", "is", null).order("finished_at", { ascending: false }).limit(1),
    admin.from("scan_jobs").select("finished_at").eq("platform", creator.platform).in("handle", ids).eq("status", "failed").order("finished_at", { ascending: false, nullsFirst: false }).limit(1),
    admin.from("brand_wall_mv").select("deals").eq("creator_id", creator.id).like("brand", "(unknown%"),
  ]);
  const stored = (row as any)?.coverage as Coverage | null, job = done?.[0] ? coverageFromJob(done[0] as any) : null;
  // A full scan newer than the record means the scan came from a worker that does not write it (a roll-back, or the days between migration and deploy).
  const stale = !!stored && !!job && job.read > 0 && job.stopped !== "quick" && Date.parse(job.at) > Date.parse(stored.at || "0") + 6 * 3600e3 && !(stored.window_days && job.window_days && job.window_days < stored.window_days);
  const coverage = stored && !stale ? stored : job || stored;
  const readAt = done?.[0]?.finished_at || coverage?.at || "", failedAt = failed?.[0]?.finished_at || null;
  return { coverage, line: coverageLine(coverage), failedAt: failedAt && (!readAt || failedAt > readAt) ? failedAt : null, unnamed: (unnamed || []).reduce((s, r) => s + Number(r.deals || 0), 0) };
}
