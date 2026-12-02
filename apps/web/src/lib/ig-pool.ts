import { supabaseAdmin } from "@/lib/supabase";
import { IgRateLimitError, type IgToken } from "@creatorlens/engine";

// The web app's view of the Instagram token pool the worker owns (apps/worker/src/index.ts).
// Same rules, so the two never fight: healthy Facebook-login tokens that are not cooling down,
// least used this hour first, and a rate limit cools tokens down the way the worker does.

export type PoolToken = IgToken & { id: string; used: number };

const hourBucket = () => { const b = new Date(); b.setMinutes(0, 0, 0); return b; };
const sameHour = (iso: string | null, bucket: Date) => !!iso && new Date(iso).getTime() === bucket.getTime();

/** Tokens that can make a call right now, least used this hour first. */
export async function igPoolTokens(): Promise<PoolToken[]> {
  const { data } = await supabaseAdmin().from("ig_connections").select("id,ig_user_id,access_token,calls_this_hour,hour_bucket")
    .eq("healthy", true).eq("api_host", "facebook").or(`cooldown_until.is.null,cooldown_until.lt.${new Date().toISOString()}`).limit(50);
  const bucket = hourBucket();
  return (data || [])
    .map((t) => ({ id: t.id as string, igUserId: t.ig_user_id as string, accessToken: t.access_token as string, used: sameHour(t.hour_bucket, bucket) ? t.calls_this_hour || 0 : 0 }))
    .sort((a, b) => a.used - b.used);
}

/** Add calls to a token's count for this hour (the worker reads the same columns to spread load). */
export async function igPoolSpend(id: string, calls: number) {
  if (calls <= 0) return;
  const admin = supabaseAdmin();
  const bucket = hourBucket();
  const { data: t } = await admin.from("ig_connections").select("calls_this_hour,hour_bucket").eq("id", id).maybeSingle();
  await admin.from("ig_connections").update({ hour_bucket: bucket.toISOString(), calls_this_hour: (sameHour(t?.hour_bucket ?? null, bucket) ? t?.calls_this_hour || 0 : 0) + calls }).eq("id", id);
}

/** Meta said slow down. Code 4 is the whole app (every token waits an hour); anything else is this token only. */
export async function igPoolCoolDown(id: string, err: unknown) {
  const admin = supabaseAdmin();
  const msg = String((err as Error)?.message || err).substring(0, 300);
  const appWide = err instanceof IgRateLimitError && err.appWide;
  const until = new Date(Date.now() + (appWide ? 60 : 45) * 60 * 1000).toISOString();
  const q = admin.from("ig_connections").update({ cooldown_until: until, last_error: msg });
  await (appWide ? q.eq("api_host", "facebook").eq("healthy", true) : q.eq("id", id));
}

/** The connection itself is dead (token revoked or expired, or Meta no longer knows its account id).
 *  Bench it for a day with the same note the worker leaves, so nothing keeps calling it. */
export const igPoolIsDead = (tok: IgToken, err: unknown) => { const msg = String((err as Error)?.message || err); return msg.includes(tok.igUserId) || /code=190\b/.test(msg); };
export async function igPoolBench(id: string, err: unknown) {
  const msg = String((err as Error)?.message || err);
  await supabaseAdmin().from("ig_connections").update({ cooldown_until: new Date(Date.now() + 24 * 3600e3).toISOString(), last_error: ("Meta rejected this Instagram connection (reconnect it in Settings): " + msg.slice(0, 160)).substring(0, 300) }).eq("id", id);
}
