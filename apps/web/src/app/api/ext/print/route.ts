import { NextResponse, type NextRequest } from "next/server";
import { profileFromKey } from "@/lib/api-key";
import { supabaseAdmin, canSeeCreator } from "@/lib/supabase";
import { startScan } from "@/lib/scan-start";
import { track } from "@/lib/track";
import { printCoverage } from "@/lib/coverage";
import { cleanRef, cleanIgRef, keyIsInsider, findCreator, brandRows, printUrl, feedUrl, scoutFeedUrl, TYPE_LABEL } from "@/lib/ext";

// Sponsorprint Chrome extension (YouTube and Instagram).
//   GET  (no handle)            -> connection check { ok, email, feed_url, ig, scout, scout_feed_url }
//                                  ig: true tells the extension this server understands platform=instagram,
//                                  so an extension updated before the site was never asks an older server.
//   GET  ?handle=<@handle|UC…>  -> does a print exist, is one running, and the brands on it.
//                                  Database only: the badge on every page costs no platform quota.
//   POST { handle, force? }     -> pull the print (same rules as the site: 14-day cache is free).
// Instagram: add platform=instagram (query on GET, body on POST); handle is the profile's username.
// Auth: Authorization: Bearer sp_… (the user's Sponsorprint key).

const FRESH_MS = 14 * 86400000;
const ACTIVE = ["queued", "running", "rate_limited"];

export async function GET(req: NextRequest) {
  const profile = await profileFromKey(req);
  if (!profile) return NextResponse.json({ ok: false, error: "Missing or invalid Sponsorprint key" }, { status: 401 });
  const q = req.nextUrl.searchParams;
  const platform = q.get("platform") === "instagram" ? "instagram" : "youtube";
  const ref = platform === "instagram" ? cleanIgRef(q.get("handle")) : cleanRef(q.get("handle"));
  if (!ref) {
    if (platform === "instagram" && q.get("handle")) return NextResponse.json({ ok: false, error: "That is not an Instagram profile" }, { status: 400 });
    const [{ data: me }, scout] = await Promise.all([supabaseAdmin().from("profiles").select("api_key").eq("id", profile.id).maybeSingle(), keyIsInsider(profile.id)]);
    // scout: this account may use Scout mode (emails in bios next to the names on screen). Team only.
    return NextResponse.json({ ok: true, email: profile.email, feed_url: me?.api_key ? feedUrl(profile.id, me.api_key) : null, ig: true, scout, scout_feed_url: scout && me?.api_key ? scoutFeedUrl(profile.id, me.api_key) : null });
  }
  const admin = supabaseAdmin();
  const creator = await findCreator(platform, ref);

  // Is a print running? Check the job the extension started, else any live job for this channel.
  const jobId = q.get("job");
  let scanning = false; let failed: string | null = null;
  if (jobId && /^[0-9a-f-]{36}$/.test(jobId)) {
    const { data: job } = await admin.from("scan_jobs").select("status,error").eq("id", jobId).maybeSingle();
    if (job && ACTIVE.includes(job.status)) scanning = true;
    if (job?.status === "failed") failed = job.error || "The print failed. Try again in a minute.";
  } else {
    const handles = [...new Set([ref, creator?.handle, creator?.external_id].filter(Boolean) as string[])];
    const { data: jobs } = await admin.from("scan_jobs").select("id").eq("platform", platform).in("handle", handles).in("status", ACTIVE).limit(1);
    scanning = !!jobs?.length;
  }

  if (!creator?.last_scanned_at) return NextResponse.json({ ok: true, printed: false, scanning, failed });

  const canSee = await canSeeCreator(profile.id, profile.plan === "admin", creator);
  // Sponsored, gifted and affiliate rows. Bare links and hashtags (mentions) stay on the full print only.
  const all = (await brandRows([creator], true)).get(creator.id) || [];
  const read = await printCoverage(creator as any);
  const brands = all.filter((x) => x.type !== "Mention").map((x) => ({ ...x, type_label: TYPE_LABEL[x.type] }));
  return NextResponse.json({
    ok: true, platform, printed: true, scanning, failed,
    fresh: Date.now() - new Date(creator.last_scanned_at).getTime() < FRESH_MS,
    locked: !canSee,
    creator: { handle: creator.handle, name: creator.display_name || creator.handle, followers: creator.followers, category: creator.category, last_scanned_at: creator.last_scanned_at },
    brand_count: brands.length,
    low_count: all.length - brands.length,
    // what the print is based on, in the site's own words, so the extension never says "no deals" about posts nobody read
    coverage: { ...read.line, unnamed: read.unnamed, failed_at: read.failedAt },
    // Not yet opened by this user: the count shows on the badge, the list arrives after one click (free for cached prints).
    brands: canSee ? brands : [],
    print_url: printUrl(creator),
  });
}

export async function POST(req: NextRequest) {
  const profile = await profileFromKey(req);
  if (!profile) return NextResponse.json({ ok: false, error: "Missing or invalid Sponsorprint key" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const platform = body.platform === "instagram" ? "instagram" : "youtube";
  const ref = platform === "instagram" ? cleanIgRef(body.handle) : cleanRef(body.handle);
  if (!ref) return NextResponse.json({ ok: false, error: platform === "instagram" ? "No Instagram profile found on this page" : "No channel found on this page" }, { status: 400 });
  const r = await startScan(profile.id, { platform, handle: ref, force: body.force === true }, "ext");
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
  // One row per click: this is what the Google Sheet feed lists.
  track(profile.id, "ext_print", { platform, handle: r.handle, cached: r.cached });
  return NextResponse.json({ ok: true, handle: r.handle, cached: r.cached, jobId: r.jobId || null });
}
