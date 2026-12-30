import { TrackerLink } from "@/components/TrackerLink";
import { ApiKey } from "@/components/ApiKey";
import { GoogleButton } from "@/components/GoogleButton";
import { ManagePlan } from "@/components/ManagePlan";
import { redirect } from "next/navigation";
import { currentProfile, currentAccess, supabaseAdmin, supabaseServer } from "@/lib/supabase";
import { connectionState } from "@/lib/source-state";

export const dynamic = "force-dynamic";

async function savePrompt(formData: FormData) {
  "use server";
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return;
  await sb.from("profiles").update({
    pitch_prompt: String(formData.get("pitch_prompt") || "").slice(0, 4000) || null,
    signature: String(formData.get("signature") || "").slice(0, 80) || null,
    email_signature: String(formData.get("email_signature") || "").slice(0, 1200) || null,
  }).eq("id", user.id);
  redirect("/settings?saved=1");
}

export default async function Settings({ searchParams }: { searchParams: Promise<{ saved?: string; ig?: string; upgraded?: string }> }) {
  const sp = await searchParams;
  const profile = await currentProfile();
  if (!profile) redirect("/login?next=/settings");
  const { insider } = await currentAccess();
  const admin = supabaseAdmin();
  const { data: hoodsLeft } = await admin.rpc("hood_remaining", { p_user: profile.id });
  const [{ data: ig }, { data: gc }, { data: ledger }] = await Promise.all([
    admin.from("ig_connections").select("ig_username,healthy,cooldown_until,created_at,owned,last_error,token_expires_at,api_host").eq("user_id", profile.id),
    admin.from("google_connections").select("email,updated_at").eq("user_id", profile.id).maybeSingle(),
    admin.from("credit_ledger").select("kind,delta,reason,created_at").eq("user_id", profile.id).order("created_at", { ascending: false }).limit(15),
  ]);
  const inviteUrl = `${process.env.NEXT_PUBLIC_APP_URL}/login?ref=${profile.referral_code}`;

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="lg:col-span-2 space-y-6">
        <form action={savePrompt} className="card p-6">
          <h2 className="h2 text-xl">Your pitch style</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">This is the skill the drafter follows. Write it the way you would brief a new teammate: tone, structure, what to lead with, what never to say. The deal evidence is added automatically.</p>
          <textarea name="pitch_prompt" rows={10} className="input-flat mt-5 font-mono text-xs leading-relaxed" defaultValue={profile.pitch_prompt || ""} placeholder={`Example:\nWarm and short, two paragraphs max. Open with the specific reason this creator fits (a past deal with them or a competitor). Second paragraph: one line on audience and format. Close with a single question. Never quote rates; ask for their budget range. No "I hope this finds you well".`} />
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <div>
              <label className="label">Sign-off phrase</label>
              <input name="signature" className="input-flat mt-1" defaultValue={profile.signature || ""} placeholder="Best" />
            </div>
            <div>
              <label className="label">Fallback signature (plain text)</label>
              {profile.signature_html ? (
                <p className="mb-1 text-[12px] text-ok">Your real Gmail signature is imported and used on drafts in your Drafts folder. Reconnect Gmail in Connections to refresh it.</p>
              ) : (
                <p className="mb-1 text-[12px] text-muted">Connect Gmail (Connections, below) and we import your actual Gmail signature. This plain-text block is only used until then.</p>
              )}
              <textarea name="email_signature" rows={5} className="input-flat mt-1 font-mono text-xs leading-relaxed" defaultValue={profile.email_signature || ""} placeholder={"Best,\nYour name\nFounder, Your Agency\nyouragency.com · 555-000-0000"} />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button className="btn-primary ml-auto">Save style</button>
            {sp.saved && <span className="font-mono text-[11px] text-ok">Saved</span>}
          </div>
        </form>

        <div className="card p-6">
          <h2 className="h2 text-xl">Connections</h2>
          <div className="mt-4 divide-y divide-line">
            <Row title="Gmail drafts" ok={!!gc}
              detail={gc ? `Connected as ${gc.email}. Pitches land silently in your Drafts folder. Drafts only; nothing is ever sent.` : "Optional. Without it, each pitch opens as a prefilled Gmail compose window for you to review. Connecting places drafts straight into your Drafts folder instead; Google shows an \"unverified app\" notice while Sponsorprint is in beta, and the connection needs renewing every 7 days."}
              action={<GoogleButton next="/settings" gmail label={gc ? "Reconnect" : "Connect Gmail"} className="btn-ghost" />} />
            <Row title="API key" ok={!!(profile as any).api_key} detail="Read-only access to your index for skills and scripts: lane leads for a creator (with contacts and tracker status), brand lookups, launches. Keep it private; rotate it any time." action={<ApiKey has={!!(profile as any).api_key} />} />
            <Row title="Outreach tracker" ok={!!(profile as any).tracker_sheet_id}
              detail={(profile as any).tracker_sheet_id ? "Linked. Every brand on your creators' pages, launches and watchlist shows whether it has been pitched (by whom, for whom, how long ago) or is on the exclusion list. Read hourly, read-only." : "Link your team's outreach tracker (a Google Sheet with an Outreach Log and exclusion tabs) and every brand in Sponsorprint shows 'pitched 12d ago by Karli', 'do not contact', or 'not contacted'. Read-only."}
              action={<TrackerLink initialId={(profile as any).tracker_sheet_id || null} note={(profile as any).tracker_note || null} connected={!!gc} />} />
            {insider ? (
              <Row title="Instagram" ok={!!ig?.length}
                detail={ig?.length ? `Connected: ${ig.map((c) => "@" + c.ig_username + ((c as any).owned ? " (insights)" : "")).join(", ")}. Each account adds 200 calls an hour; accounts marked insights are in your business portfolio, so saves, shares and reach are read for them daily. ${ig.some((c) => connectionState(c as any).state === "broken") ? `${ig.filter((c) => connectionState(c as any).state === "broken").map((c) => "@" + c.ig_username).join(", ")} needs reconnecting: Instagram no longer accepts the login.` : ig.some((c) => connectionState(c as any).state === "slow") ? "Resting after a rate limit." : "Working."}` : "Connect your Instagram Business or Creator account. It adds scanning capacity for everyone."}
                action={<a href="/api/ig/connect" className="btn-ghost">{ig?.length ? "Add another" : "Connect Instagram"}</a>} />
            ) : (
              <Row title="Instagram" ok
                detail="Instagram scans run on Sponsorprint's own connection; nothing to set up. Connecting your own Business account to add capacity is coming after Meta's app review." />
            )}
            {sp.ig === "ok" && <p className="pt-3 font-mono text-[11px] text-ok">Instagram connected.</p>}
            {sp.ig && sp.ig !== "ok" && <p className="pt-3 font-mono text-[11px] text-bad">{decodeURIComponent(sp.ig)}</p>}
          </div>
        </div>
      </div>

      <div className="space-y-6">
        <div className="card p-6">
          <h2 className="h2 text-xl">Plan</h2>
          <p className="mt-1 flex items-center gap-2"><span className="pill-accent">{profile.plan === "trial" ? "free" : profile.plan}</span>{profile.plan_status && profile.plan_status !== "active" && <span className="pill-warn">{profile.plan_status}</span>}{profile.plan_renews_at && <span className="num text-[11px] text-dim">renews {new Date(profile.plan_renews_at).toLocaleDateString()}</span>}</p>
          {sp.upgraded && <p className="mt-2 text-sm text-ok">You&apos;re upgraded. Credits refill every billing cycle.</p>}
          {(profile.plan === "trial" || profile.plan === "pro") && (
            <div className="mt-3 grid grid-cols-2 gap-3 text-center">
              <div className="rounded-lg bg-surface2 p-3"><div className="num text-2xl font-semibold">{hoodsLeft ?? 0}</div><div className="label">neighborhoods left · 30 days</div></div>
              {profile.plan === "trial" && <div className="rounded-lg bg-surface2 p-3"><div className="num text-2xl font-semibold">{profile.reveal_credits}</div><div className="label">reveals left</div></div>}
              <div className="rounded-lg bg-surface2 p-3"><div className="num text-2xl font-semibold">{profile.draft_credits}</div><div className="label">drafts left</div></div>
              <div className="rounded-lg bg-surface2 p-3"><div className="num text-2xl font-semibold">{profile.research_credits}</div><div className="label">research left</div></div>
            </div>
          )}
          <div className="mt-4 flex gap-2">
            {(profile.plan === "trial") && <a href="/pricing" className="btn-dark">Upgrade</a>}
            {profile.stripe_customer_id && <ManagePlan />}
          </div>
          <h3 className="mt-6 text-sm font-medium">Invite a teammate</h3>
          <p className="mt-1 text-xs text-muted">You both get 5 pitch drafts when they sign up.</p>
          <input readOnly className="input-flat mt-2 font-mono text-[11px]" value={inviteUrl} />
        </div>
        <div className="card p-6">
          <h2 className="label">Recent activity</h2>
          <ul className="mt-3 space-y-1.5 font-mono text-[11px] text-muted">
            {(ledger || []).map((l, i) => (
              <li key={i} className="flex justify-between"><span>{l.reason} ({l.kind})</span><span className={l.delta > 0 ? "text-ok" : ""}>{l.delta > 0 ? "+" : ""}{l.delta}</span></li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Row({ title, ok, detail, action }: { title: string; ok: boolean; detail: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-3">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${ok ? "bg-ok" : "bg-line2"}`} />
      <div className="flex-1"><div className="text-sm font-medium">{title}</div><div className="mt-0.5 text-xs leading-relaxed text-muted">{detail}</div></div>
      {action}
    </div>
  );
}
