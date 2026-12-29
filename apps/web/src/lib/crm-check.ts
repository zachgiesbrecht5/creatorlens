// "Can I write to them?", answered from everything on file: the roster, agreements, the house inbox, the outreach log,
// saved and scheduled drafts, bounced addresses. Used by the check box, the pitch button and the outreach API.
import { supabaseAdmin } from "@/lib/supabase";
import { crmKey, domainOf, localDate, outreachCheck, trackerCreators, addDays, type CheckLine, type CheckLevel, type Term, type TrackerLite } from "@creatorlens/engine";

export type House = { orgId: string; ownerId: string; settings: Record<string, any> };
/** The house org, for callers that arrive with an API key or from outside the CRM pages. */
export async function houseOf(orgId: string | null | undefined): Promise<House | null> {
  if (!orgId) return null;
  const { data: org } = await supabaseAdmin().from("orgs").select("id,owner_id,crm").eq("id", orgId).eq("is_house", true).maybeSingle();
  return org?.owner_id && org.crm && Object.keys(org.crm).length ? { orgId: org.id, ownerId: org.owner_id, settings: org.crm } : null;
}
const host = (w: string | null | undefined) => (w ? String(w).replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#].*$/, "").toLowerCase() : "");
const trackerKey = (s: string) => String(s || "").toLowerCase().replace(/\b(the|inc|llc|ltd|co|corp|company)\b/g, "").replace(/[^a-z0-9]/g, "");

/** `creator` is a roster id, a handle or a name. An unknown one is an error, not a pass. */
export async function checkOutreach(house: House, a: { creator?: string | null; brand: string; email?: string | null }): Promise<{ level: CheckLevel; lines: CheckLine[]; creator: string | null } | { error: string }> {
  const sb = supabaseAdmin(); const brand = a.brand.trim().slice(0, 120), email = String(a.email || "").trim().toLowerCase().slice(0, 200); const key = crmKey(brand), tkey = trackerKey(brand), dom = domainOf(email); const today = localDate(new Date(), house.settings.tz || "America/Vancouver");
  if (!key) return { error: "Which brand?" };
  const [{ data: roster }, { data: team }] = await Promise.all([
    sb.from("roster_creators").select("id,name,handle,aliases,emails,creator_email,crm_status,crm_strategy").eq("user_id", house.ownerId), sb.from("profiles").select("id,email,full_name,role").eq("org_id", house.orgId),
  ]);
  const want = String(a.creator || "").trim().replace(/^@/, "").toLowerCase();
  const who = want ? (roster || []).find((r) => r.id === want) || (roster || []).find((r) => String(r.handle || "").replace(/^@/, "").toLowerCase() === want) || (roster || []).find((r) => r.id === trackerCreators(want, roster || [])[0]) : null;
  if (want && !who) return { error: `Nobody called ${a.creator} is on the roster` };
  const person = new Map((team || []).map((p) => [p.id, String(p.full_name || p.email).split(/\s+/)[0]])), name = new Map((roster || []).map((r) => [r.id, r.name]));
  // the first letters of the name are enough to pull anything that could be this brand; the rules decide what really is
  const stem = key.slice(0, Math.min(5, key.length)); const or = (parts: (string | null)[]) => parts.filter(Boolean).join(","); const safeDom = /^[a-z0-9.-]+$/.test(dom) ? dom : "";
  const [{ data: terms }, { data: threads }, { data: rows }, { data: drafts }, { data: dead }, { data: brands }, { data: mailbox }] = await Promise.all([
    who ? sb.from("crm_terms").select("*").eq("org_id", house.orgId).eq("roster_creator_id", who.id) : Promise.resolve({ data: [] as any[] }),
    sb.from("crm_threads").select("thread_id,roster_creator_id,project_id,owner_id,brand,counterpart,subject,messages,last_inbound_at,last_outbound_at").eq("org_id", house.orgId).gte("updated_at", addDays(today, -60)).or(or([`brand_key.ilike.${stem}*`, safeDom ? `counterpart.eq.${safeDom}` : null])).limit(300),
    sb.from("tracker_rows").select("tab,brand_key,domain,date_sent,last_touch,sent_by,creator,contact_email,status,notes").eq("user_id", house.ownerId).or(or([tkey ? `brand_key.eq.${tkey}` : null, safeDom ? `domain.eq.${safeDom}` : null, safeDom ? `sent_by.eq.${safeDom}` : null])).limit(400),
    sb.from("crm_drafts").select("user_id,thread_id,message_id,to_emails,brand,roster_creator_id,written_at,send_at").eq("org_id", house.orgId).or(or([`brand.ilike.${brand.replace(/[^A-Za-z0-9 ]/g, " ").trim().slice(0, 6)}*`, email && /^[a-z0-9._%+-]+@[a-z0-9.-]+$/.test(email) ? `to_emails.cs.{${email}}` : null])).limit(200),
    email ? sb.from("crm_addresses").select("email,state,note,seen_at,source_url").eq("org_id", house.orgId).eq("email", email) : Promise.resolve({ data: [] as any[] }),
    sb.from("brands").select("id,name,category,website").eq("key", key).order("deal_count", { ascending: false }).limit(1),
    sb.from("profiles").select("email").eq("id", house.settings.mailbox_user_id || house.ownerId).maybeSingle(),
  ]);
  const b = brands?.[0]; const { data: known } = b ? await sb.from("contacts").select("email").eq("brand_id", b.id).limit(50) : { data: [] as { email: string | null }[] };
  const link = (t: string | null, box = "all") => (t && mailbox?.email ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox.email)}#${box}/${t}` : null);
  const free = /^(gmail|yahoo|outlook|hotmail|icloud)\./; const domains = [host(b?.website), ...(known || []).map((c) => domainOf(c.email)), ...(rows || []).map((r) => r.domain || "")].filter((d) => d && !free.test(d));
  const r = outreachCheck({
    today, tz: house.settings.tz || "America/Vancouver", brand, email: email || null, sells: b?.category || null, brandDomains: [...new Set(domains)], teamDomains: [...new Set((team || []).map((p) => domainOf(p.email)).filter((d) => d && !free.test(d)))],
    creator: who ? { id: who.id, name: who.name, active: who.crm_status === "active", avoid: (who.crm_strategy?.no_brands || []) as string[] } : null, terms: (terms || []) as Term[],
    threads: (threads || []).map((t) => ({ ...t, url: link(t.thread_id), ownerName: t.owner_id ? person.get(t.owner_id) || null : null, creatorName: t.roster_creator_id ? name.get(t.roster_creator_id) || null : null })),
    tracker: ((rows || []) as TrackerLite[]).map((t) => ({ ...t, creator_ids: t.tab === "outreach" ? trackerCreators(t.creator, roster || []) : [] })),
    drafts: (drafts || []).map((d) => ({ to_email: d.to_emails?.[0] || null, brand: d.brand, roster_creator_id: d.roster_creator_id, written_at: d.written_at, send_at: d.send_at && new Date(d.send_at).getTime() > Date.now() ? d.send_at : null, who: person.get(d.user_id) || null, url: null })),
    addresses: (dead || []).map((d) => ({ ...d, url: d.source_url })),
  });
  return { ...r, creator: who?.name || null };
}
/** The ones a person can't wave through: the email would be wrong whoever sends it. */
export const HARD_STOPS = ["left_creator", "bad_address", "own_address", "no_reply", "bounced", "gone"];
