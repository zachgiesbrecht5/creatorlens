import { EmailNotes } from "@/components/EmailNotes";
import { emailNotes } from "@/lib/email-notes";
import Link from "next/link";
import { supabaseAdmin, currentUser, currentAccess, canSeeCreator } from "@/lib/supabase";
import { UnlockCreator } from "@/components/UnlockCreator";
import { PrinterMachine } from "@/components/PrinterMachine";
import type { TL } from "@/components/PrintTimeline";
import { Reprint } from "@/components/Reprint";
import { WatchButton } from "@/components/WatchButton";
import { LaneFollowButton } from "@/components/LaneFollowButton";
import { portalViewer } from "@/lib/creator-portal";
import { NeighborsButton } from "@/components/NeighborsButton";
import { Tour } from "@/components/Tour";
import { PRINT_TOUR } from "@/components/tours";
import { Missing } from "@/components/Missing";
import { HookCard } from "@/components/HookCard";
import { trackerStatuses } from "@/lib/tracker";
import { BrandWall, type WallCard, type RosterCreator } from "@/components/BrandWall";
import { PrintingScan } from "@/components/PrintingScan";
import { fmt } from "@/lib/fmt";
import { printCoverage, readFrom } from "@/lib/coverage";
import { ownNames } from "@/lib/own-names";
import { allRows } from "@/lib/rows";
import { unverified } from "@/lib/unverified";

export const dynamic = "force-dynamic";

export default async function CreatorPage({ params, searchParams }: { params: Promise<{ platform: string; handle: string }>; searchParams: Promise<{ pitch?: string; from?: string }> }) {
  const { platform, handle } = await params;
  const sp = await searchParams;
  const user = await currentUser();
  const admin = supabaseAdmin();
  const p = platform === "instagram" ? "instagram" : "youtube";
  const h = decodeURIComponent(handle).replace(/^@/, "");

  const { data: creator } = await admin.from("creators").select("*").eq("platform", p).or(`handle.ilike.${h},external_id.eq.${h}`).maybeSingle();
  // most YouTube jobs are filed under the channel id, not the handle, so look for both
  const jobKeys = [...new Set([h, h.toLowerCase(), creator?.handle, creator?.external_id].filter(Boolean) as string[])];
  const { data: job } = await admin.from("scan_jobs").select("id,status,error,created_at").eq("platform", p).in("handle", jobKeys).order("created_at", { ascending: false }).limit(1).maybeSingle();

  if (!creator) {
    return (
      <div className="mx-auto max-w-xl py-10 text-center">
        {job && (job.status === "queued" || job.status === "running" || job.status === "rate_limited") ? (
          <PrintingScan jobId={job.id} initialStatus={job.status} handle={h} platform={p} />
        ) : job?.status === "failed" ? (
          <div className="card mt-8 border-bad/30 bg-badSoft p-6 text-sm text-bad">Scan failed: {job.error}. Your credit was refunded.</div>
        ) : (
          <p className="mt-6 text-muted"><span className="label mr-2">{p === "youtube" ? "YouTube" : "Instagram"} · @{h}</span> Not indexed yet. <Link href="/" className="text-accent underline-offset-2 hover:underline">Scan it from the home page.</Link></p>
        )}
      </div>
    );
  }

  const { admin: seesAll, insider: isHouse } = await currentAccess();
  const unlocked = await canSeeCreator(user?.id || null, seesAll, creator);
  const { data: wall } = await admin.from("brand_wall_mv").select("*").eq("creator_id", creator.id).order("deals", { ascending: false }).order("best_score", { ascending: false });
  const { data: hides } = user ? await admin.from("partnership_hides").select("brand_id").eq("user_id", user.id).eq("creator_id", creator.id) : { data: [] };
  const hidden = new Set((hides || []).map((h: any) => h.brand_id));
  const cards = await ownNames(admin, creator.id, ((wall || []) as WallCard[]).filter((c) => !c.is_junk && !hidden.has(c.brand_id)));
  const read = await printCoverage(creator);
  const { data: watchRow } = user ? await admin.from("watchlist").select("handle,roster_creator_id").eq("user_id", user.id).eq("platform", p).eq("handle", creator.handle.toLowerCase()).maybeSingle() : { data: null };
  const watching = !!watchRow;
  const watchFor = watchRow?.roster_creator_id || null;
  // a creator (or a manager previewing one) gets their own lane button, not the manager's watch control
  const viewer = user ? await portalViewer() : null;
  const laneRow = viewer ? (await admin.from("watchlist").select("added_by").eq("roster_creator_id", viewer.roster.id).eq("platform", p).ilike("handle", creator.handle).maybeSingle()).data : null;
  const laneMuted = viewer && laneRow ? !!(await admin.from("lane_mutes").select("handle").eq("roster_creator_id", viewer.roster.id).eq("platform", p).ilike("handle", creator.handle).maybeSingle()).data : false;
  // the map: every dated deal by brand, plus the "why then" lines
  const [dealMonths, { data: insights }] = await Promise.all([
    allRows<{ brand_id: string; published_at: string }>((a, b) => admin.from("partnerships").select("brand_id,published_at").eq("creator_id", creator.id).neq("status", "rejected").not("published_at", "is", null).order("id").range(a, b)),
    admin.from("deal_insights").select("brand_id,why,season").eq("creator_id", creator.id),
  ]);
  const whyBy = new Map((insights || []).map((i) => [i.brand_id, i]));
  const monthsBy = new Map<string, Set<string>>();
  for (const d of dealMonths) { const m = String(d.published_at).slice(0, 7); (monthsBy.get(d.brand_id) || monthsBy.set(d.brand_id, new Set()).get(d.brand_id)!).add(m); }
  // Email notes: lines this creator said out loud (not ones shared with other creators, which are trending sounds)
  let heardLines: { url: string; text: string }[] = [];
  { const { data: hl } = await admin.from("heard_lines").select("key,url,text").eq("creator_id", creator.id).order("created_at", { ascending: false }).limit(12);
    if (hl?.length) { const { data: shared } = await admin.from("heard_lines").select("key").in("key", hl.map((h) => h.key)).neq("creator_id", creator.id).limit(200); const sounds = new Set((shared || []).map((x) => x.key)); heardLines = hl.filter((h) => !sounds.has(h.key)).map((h) => ({ url: h.url, text: h.text })); } }
  // Missing opportunities: brands paying other creators in this lane, not (yet) this one.
  const myBrandIds = new Set(cards.map((c) => c.brand_id));
  let missing: { brand_id: string; brand: string; website: string | null; creators: number; sample: string[] }[] = [];
  if (creator.category) {
    const laneRows = await allRows((a, b) => admin.from("brand_wall_mv").select("brand_id,brand,website,creator_id,is_junk,is_self_brand,is_mass_sponsor,creators!partnerships_creator_id_fkey!inner(category,display_name,handle)").eq("creators.category", creator.category).neq("creator_id", creator.id).eq("is_junk", false).eq("is_self_brand", false).eq("is_mass_sponsor", false).order("creator_id").order("brand_id").range(a, b), 8000);
    const agg = new Map<string, { brand_id: string; brand: string; website: string | null; creators: Set<string>; sample: string[] }>();
    for (const r of laneRows as any[]) {
      if (myBrandIds.has(r.brand_id)) continue;
      const e = agg.get(r.brand_id) || agg.set(r.brand_id, { brand_id: r.brand_id, brand: r.brand, website: r.website, creators: new Set(), sample: [] }).get(r.brand_id)!;
      if (!e.creators.has(r.creator_id)) { e.creators.add(r.creator_id); if (e.sample.length < 3) e.sample.push(r.creators?.display_name || r.creators?.handle); }
    }
    missing = [...agg.values()].filter((e) => e.creators.size >= 2).sort((a, b) => b.creators.size - a.creators.size).slice(0, 8).map((e) => ({ ...e, creators: e.creators.size }));
  }
  const missingTracker = user && missing.length ? await trackerStatuses(user.id, missing.map((m) => ({ id: m.brand_id, name: m.brand, website: m.website }))) : {};
  for (const m of missing as any[]) m.tracker = missingTracker[m.brand_id] || null;
  // Neighbors already found for this creator (by anyone in the house, or this user)
  const { data: hoodRow } = await admin.from("neighborhoods").select("id,candidates,user_id").eq("creator_id", creator.id).eq("status", "done").order("created_at", { ascending: false }).limit(5);
  const hood = (hoodRow || []).find((h) => (h.candidates || []).length > 0 && (h.user_id === user?.id || seesAll));
  const neighbors = hood ? ((hood.candidates || []) as any[]).slice(0, 3).map((c) => ({ id: hood.id, handle: c.handle, platform: c.platform, name: c.display_name, avatar: c.avatar_url })) : [];
  const timeline: TL[] = cards.filter((c) => !c.is_self_brand && !unverified(c)).map((c) => ({ brand_id: c.brand_id, brand: c.brand, category: c.category, months: [...(monthsBy.get(c.brand_id) || [])], why: whyBy.get(c.brand_id)?.why || null, season: whyBy.get(c.brand_id)?.season || null, repeat: !!c.repeat_partner, deals: Number(c.deals) }));
  const whyMap: Record<string, { why: string; season: string | null }> = Object.fromEntries((insights || []).map((i) => [i.brand_id, { why: i.why, season: i.season }]));
  const { data: roster } = user ? await admin.from("roster_creators").select("id,name,handle,platform,followers").eq("user_id", user.id).order("name") : { data: [] };
  const highMed = cards.filter((c) => c.best_label !== "Low");
  const repeat = highMed.filter((c) => c.repeat_partner).length;
  const active = job && ["queued", "running", "rate_limited"].includes(job.status);

  const header = (
    <>
      {active && job && (
        <div className="mb-5 rounded-xl border border-warn/40 bg-warn/10 p-4">
          <div className="mb-2 text-[13px]"><b>Re-printing now.</b> Everything below is the previous print (from {creator.last_scanned_at ? new Date(creator.last_scanned_at).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "earlier"}); it refreshes by itself when the new one lands, and the PDF button updates then too.</div>
          <PrintingScan jobId={job.id} initialStatus={job.status} handle={creator.handle} platform={p} />
        </div>
      )}
      <div className="pw-top">
        <div className="pw-id">
          {creator.avatar_url ? <img src={creator.avatar_url} alt="" className="pw-avatar" /> : <div className="pw-avatar bg-surface2" />}
          <div className="min-w-0">
            <div className="rc-head" style={{ display: "flex", gap: 10 }}><span>{p === "youtube" ? "YouTube" : "Instagram"} · @{creator.handle}</span>{creator.category && creator.category !== "Other" && <Link href={`/brands?cat=${encodeURIComponent(creator.category)}`} className="hover:text-accent">{creator.category}</Link>}</div>
            <div className="pw-name truncate">{creator.display_name || creator.handle}</div>
            <div className="pw-meta">
              <a className="hover:text-accent" href={p === "youtube" ? `https://youtube.com/@${creator.handle}` : `https://instagram.com/${creator.handle}`} target="_blank" rel="noreferrer">open profile ↗</a>
              <span>{fmt(creator.followers)} {p === "youtube" ? "subscribers" : "followers"}</span>
              <span>printed {creator.last_scanned_at ? new Date(creator.last_scanned_at).toLocaleDateString() : "never"}</span>
            </div>
            <div className={`mt-1 text-[12px] ${read.line.complete ? "text-muted" : "text-warn"}`}>{read.line.text}</div>
            {read.failedAt && <div className="mt-0.5 text-[12px] text-bad">The latest re-print, on {new Date(read.failedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}, failed. This is the print from before it.</div>}
            {user && <div className="pw-actions" data-tour="actions">
              {!active && <Reprint platform={p} handle={creator.handle} />}
              {viewer ? <LaneFollowButton platform={p} handle={creator.handle} initial={!!laneRow && !laneMuted} addedBy={laneMuted ? "muted" : laneRow?.added_by || null} firstName={String(viewer.roster.name || "").split(" ")[0]} />
                : <WatchButton platform={p} handle={creator.handle} initial={watching} roster={(roster || []).map((r) => ({ id: r.id, name: r.name }))} initialFor={watchFor} />}
              {!viewer && <NeighborsButton creatorId={creator.id} paused={process.env.NEIGHBORHOODS_PAUSED === "1"} />}
              {unlocked && active && <span className="btn-like opacity-50" title="Re-printing; the PDF updates when the new print lands">download PDF ↓</span>}
              {unlocked && !active && <a href={`/api/print/pdf?platform=${p}&handle=${encodeURIComponent(creator.handle)}`} className="btn-like" title="Two pages written to the creator: their top posts, the brands we found, and the brands we'd pitch them to. Made to attach to a first email.">download PDF ↓</a>}
              {unlocked && !active && <a href={`/api/print/pdf?platform=${p}&handle=${encodeURIComponent(creator.handle)}&full=1`} className="btn-like" title="The same two pages plus the detail: what we noticed, the 24-month map, top posts, and every disclosed deal with links">full PDF ↓</a>}
              {unlocked && p === "youtube" && <Link href={`/c/youtube/${encodeURIComponent(creator.handle)}/titles`} className="btn-like" title="Every title scored against the channel's own median, the patterns that travel, and a note you can send the creator">Title Lab →</Link>}
            </div>}
            {unlocked && !viewer && (creator as any).performance && <div className="ms"><EmailNotes notes={emailNotes((creator as any).performance, heardLines)} firstName={String(creator.display_name || creator.handle).split(" ")[0]} stale={!Array.isArray((creator as any).performance.recent)} /></div>}
            {user && (missing.length > 0 || neighbors.length > 0) && <Missing missing={missing} neighbors={neighbors} lane={creator.category || "this lane"} creatorId={creator.id} platform={p} />}
          </div>
        </div>
        <div className="pw-stats">
          <div><b>{highMed.length}</b>brands</div>
          <div><b>{highMed.reduce((s, c) => s + Number(c.deals), 0)}</b>deals</div>
          <div><b className={repeat > 0 ? "ok" : ""}>{repeat}</b>repeat 30d+</div>
        </div>
      </div>
      {creator.bio && <div className="pw-bio" title={creator.bio}>{creator.bio}</div>}
    </>
  );

  return (
    <div>
      {active && !cards.length ? (
        <PrintingScan jobId={job!.id} initialStatus={job!.status} handle={creator.handle} platform={p} />
      ) : !unlocked ? (
        <>
          <div className="pw-machine"><PrinterMachine lcd="LOCKED" /></div>
          <div className="pw" style={{ paddingBottom: 0 }}>{header}</div>
          <UnlockCreator platform={p} handle={creator.handle} signedIn={!!user} brands={highMed.length} />
        </>
      ) : (
        <>
          {sp.from && <div className="mx-auto mb-3 max-w-5xl num text-[11px] text-dim"><Link href={sp.from} className="hover:text-accent">← back to {sp.from.startsWith("/n/") ? "the neighborhood" : "Start"}</Link></div>}
      {user && <Tour id="print" steps={PRINT_TOUR} />}
      {unlocked && (creator as any).performance?.top?.length > 0 && (() => { const perf = (creator as any).performance; const hooks = (perf.hooks || []).filter((h: any) => h.hook !== "Other").slice(0, 4); return (
        <section className="mx-auto mt-6 max-w-5xl">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <div><div className="label">What's performing</div><div className="text-[13px] text-muted">Best {Math.min(6, perf.top.length)} of {perf.items} posts · median {perf.median >= 1e3 ? `${Math.round(perf.median / 1e3)}K` : perf.median} {perf.metric_label}. The bold line is what a viewer hears or sees first; the rows under it show the other channels.</div></div>
            {(perf.openers?.length ? <div className="num text-[11px] text-muted">openings they repeat: {(perf.openers as any[]).slice(0, 4).map((o) => `"${o.label}" ×${o.count}${o.mult ? ` (${o.mult}x median)` : ""}`).join(" · ")}</div> : hooks.length > 0 ? <div className="num text-[11px] text-muted">openers that work: {hooks.map((h: any) => `"${h.hook}" ×${h.count}`).join(" · ")}</div> : null)}
          </div>
          <div className="grid gap-2 md:grid-cols-2">{perf.top.slice(0, 6).map((t: any, i: number) => <HookCard key={t.url} t={t} rank={i + 1} perf={perf} platform={p} creatorId={isHouse ? creator.id : undefined} />)}</div>
        </section>); })()}
      <BrandWall header={header} timeline={timeline} why={whyMap} pitchFor={sp.pitch || null} cards={cards} creator={{ id: creator.id, handle: creator.handle, platform: p, displayName: creator.display_name || creator.handle }} read={{ ...read.line, unnamed: read.unnamed, from: readFrom(read.coverage) }} signedIn={!!user} roster={(roster || []) as RosterCreator[]} />
        </>
      )}
    </div>
  );
}

