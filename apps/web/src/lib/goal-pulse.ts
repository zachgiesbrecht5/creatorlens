// The year's goal for the foot of the menu. It's on every page, so it's worked out at most once every five minutes,
// with the same sums the Plan page uses.
import { unstable_cache } from "next/cache";
import { localDate } from "@creatorlens/engine";
import { supabaseAdmin } from "@/lib/supabase";
import { bookedMonthOf, inBoth, loadBooked, usdCad, type CrmUser } from "@/lib/crm";
import { planSettings } from "@/lib/crm-plan";

export const goalPulse = unstable_cache(async (): Promise<{ year: number; target: number; booked: number; n: number; tz: string } | null> => {
  const { data: org } = await supabaseAdmin().from("orgs").select("id,owner_id,crm").eq("is_house", true).limit(1).maybeSingle();
  if (!org?.owner_id || !org.crm || !Object.keys(org.crm).length) return null;
  const tz = org.crm.tz || "America/Vancouver";
  const house: CrmUser = { id: org.owner_id, name: "", email: "", orgId: org.id, ownerId: org.owner_id, admin: true, settings: org.crm, tz, today: localDate(new Date(), tz), mailbox: null };
  const plan = planSettings(org.crm);
  const inYear = (await loadBooked(house, [])).filter((b) => (bookedMonthOf(b, house) || "").startsWith(String(plan.year)));
  return { year: plan.year, target: plan.targetUsd, booked: inBoth(inYear.map((b) => ({ amount: b.rate, currency: b.currency })), usdCad(house).rate).usd, n: inYear.length, tz };
}, ["goal-pulse-v1"], { revalidate: 300 });
