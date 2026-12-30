// What a scan leaves behind besides its deals: how much it read, what the second detector would have changed,
// the captions it read, and which stored rows the new reading no longer supports.
//
// Everything here needs migrations 0078 to 0080. The worker looks once at what the database has and skips the
// rest, so it can be deployed before or after them.
import type { SupabaseClient } from "@supabase/supabase-js";
import { isMarkedPaid, withoutGuess } from "@creatorlens/engine";
import type { Coverage, ReadItem, ShadowDiff } from "@creatorlens/engine";

const log = (...a: unknown[]) => console.log(new Date().toISOString(), "[record]", ...a);

export interface DbFeatures { coverage: boolean; relationship: boolean; items: boolean; shadow: boolean; brandReview: boolean }
let known: DbFeatures | null = null, checkedAt = 0;
/** Which of the new columns and tables exist. Checked again every ten minutes until all of them do. */
export async function dbFeatures(sb: SupabaseClient, must = false): Promise<DbFeatures> {
  if (known && (Object.values(known).every(Boolean) || Date.now() - checkedAt < 10 * 60e3)) return known;
  const before = known; let unsure = false, blind = false;
  const has = async (table: string, col: string) => {
    for (let i = 0; i < 2; i++) { const { error } = await sb.from(table).select(col).limit(1); if (!error) return true; if (notThere(error.message)) return false; }
    unsure = true; if (col === "relationship") blind = true; return false;
  };
  const [coverage, relationship, items, shadow, brandReview] = await Promise.all([has("creators", "coverage"), has("partnerships", "relationship"), has("content_items", "content_id"), has("detector_shadow", "id"), has("brands", "review_reason")]);
  const found = { coverage, relationship, items, shadow, brandReview };
  if (blind && !before && must) throw new Error("The database did not answer; the scan is not saved without what people decided on it");      // the other tables belong to switches: a scan can do without them
  if (unsure) return before || found;                                                       // the database did not answer: that says nothing about its columns, so ask again next time
  known = found; checkedAt = Date.now();
  return known;
}
/** Look again: used when the database refuses a column it had a moment ago. */
export const forgetFeatures = () => { known = null; checkedAt = 0; };
export const missingColumn = (message: string) => /could not find the .*(?:column|table).*schema cache|column .* does not exist/i.test(message);      // not "Could not query the database for the schema cache": that is a restart
const notThere = (message: string) => missingColumn(message) || /relation .* does not exist|could not find the table/i.test(message);

/** Every row of a query, whatever the API's 1,000-row ceiling. `page` must apply a stable order and the given range. */
export async function allRows<T = any>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, size = 1000, max = 200_000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < size) break;
  }
  return out;
}

let homes: { at: number; map: Map<string, string> } | null = null;
/** Names filed under another record: "demcoproducts" -> "Demco". Empty until migration 0082 is there. Read again every ten minutes. */
export async function brandHomes(sb: SupabaseClient, nameKey: (name: string) => string): Promise<Map<string, string>> {
  if (homes && Date.now() - homes.at < 10 * 60e3) return homes.map;
  const map = new Map<string, string>();
  try {
    const pairs = await allRows<{ second_key: string; main_key: string }>((a, b) => sb.from("brand_merges").select("second_key,main_key").order("second_key").range(a, b) as any), mains = [...new Set(pairs.map((p) => p.main_key))], names = new Map<string, string>();
    for (let i = 0; i < mains.length; i += 200) { const { data, error } = await sb.from("brands").select("key,name").in("key", mains.slice(i, i + 200)); if (error) throw new Error(error.message); for (const b of data || []) names.set(b.key, withoutGuess(b.name)); }
    const next = new Map(pairs.map((p) => [p.second_key, p.main_key])), last = (k: string) => { for (let i = 0; i < 5 && next.has(k); i++) k = next.get(k)!; return k; };      // a > b and b > c: a is c
    for (const p of pairs) { const main = last(p.main_key), n = names.get(main); if (n && main !== p.second_key) map.set(p.second_key, nameKey(n) === main ? n : main); }      // a record that is gone takes nothing
  } catch (e: any) { if (!notThere(String(e?.message || e))) { log("brand pairs could not be read", e?.message); return homes?.map ?? map; } }
  homes = { at: Date.now(), map };
  return map;
}
export const forgetHomes = () => { homes = null; };

/**
 * The coverage a print should show after this scan. A quick background scan never replaces a wider reading:
 * the deals from the wider one are still on the print, so its reach is still true.
 */
export function mergeCoverage(prev: Coverage | null | undefined, next: Coverage): Coverage {
  if (!prev || next.read === 0 && prev.read === 0) return next;
  if (next.read === 0) return prev;                                                        // an empty answer from the platform is not a new history
  if (next.stopped === "quick" && prev.stopped !== "quick" && prev.read >= next.read) return prev;
  // The newest posts were read again; the older ones an earlier, longer scan read are still on the print.
  if ((next.stopped === "unknown" || (next.stopped === "post_limit" && prev.stopped !== "unknown")) && prev.stopped !== "quick" && !next.window_days && prev.read > next.read) return { ...prev, newest: next.newest || prev.newest, total: next.total ?? prev.total, detector: next.detector, sources: next.sources, at: next.at };
  if (next.window_days && prev.window_days && next.window_days < prev.window_days && (prev.stopped === "window" || prev.stopped === "post_limit")) return prev;      // twelve months read in the background, after twenty-four read in full
  return next;
}

/** Has a scan with this reader already gone back `posts` posts, or to the first one? Then the usual length is enough: the older deals stay on the print. */
export async function readThatFar(sb: SupabaseClient, handle: string, posts: number, detector: string): Promise<boolean> {
  if (!(await dbFeatures(sb)).coverage) return false;
  const { data } = await sb.from("creators").select("coverage").eq("platform", "instagram").eq("handle", handle.replace(/^@/, "").toLowerCase()).limit(1), c = (data?.[0] as any)?.coverage as Coverage | null | undefined;
  return !!c && c.detector === detector && (c.stopped === "end" || c.read >= posts * 0.95);
}

export async function saveCoverage(sb: SupabaseClient, jobId: string, creatorId: string, coverage: Coverage | undefined) {
  if (!coverage || !(await dbFeatures(sb)).coverage) return;
  const { data: c } = await sb.from("creators").select("coverage").eq("id", creatorId).maybeSingle();
  const merged = mergeCoverage((c as any)?.coverage, coverage);
  const { error } = await sb.from("creators").update({ coverage: merged }).eq("id", creatorId);
  if (error) log("coverage save failed", error.message);
  await sb.from("scan_jobs").update({ coverage }).eq("id", jobId);
}

/** A verdict belongs to the two readings it was given on. When either changes the post is judged again, and a post the detectors now agree on leaves the list. */
export function shadowChanges(stored: { content_id: string; v1: string[]; v2: string[]; verdict: string | null }[], shadow: ShadowDiff[], readIds: Iterable<string>): { again: Set<string>; agreed: string[] } {
  const now = new Map(shadow.map((d) => [d.contentId, d])), read = new Set(readIds), again = new Set<string>(), agreed: string[] = [];
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  for (const s of stored) { const d = now.get(s.content_id); if (d) { if (s.verdict && !(same(s.v1, d.before) && same(s.v2, d.after))) again.add(s.content_id); } else if (read.has(s.content_id)) agreed.push(s.content_id); }
  return { again, agreed };
}
export async function saveShadow(sb: SupabaseClient, jobId: string, creatorId: string, platform: string, shadow: ShadowDiff[] | undefined, readIds: string[] = []) {
  if (!shadow || !(await dbFeatures(sb)).shadow) return;
  const stored = await allRows<{ content_id: string; v1: string[]; v2: string[]; verdict: string | null }>((a, b) => sb.from("detector_shadow").select("content_id,v1,v2,verdict").eq("creator_id", creatorId).order("content_id").range(a, b) as any);
  const { again, agreed } = shadowChanges(stored, shadow, readIds);
  const rows = shadow.slice(0, 300).map((d) => ({ job_id: jobId, creator_id: creatorId, platform, content_id: d.contentId, content_url: d.url, content_title: d.title.slice(0, 200), v1: d.before, v2: d.after }));
  for (const part of [rows.filter((r) => !again.has(r.content_id)), rows.filter((r) => again.has(r.content_id)).map((r) => ({ ...r, verdict: null }))]) if (part.length) { const { error } = await sb.from("detector_shadow").upsert(part, { onConflict: "creator_id,content_id" }); if (error) { log("shadow save failed", error.message); return; } }
  for (let i = 0; i < agreed.length; i += 200) await sb.from("detector_shadow").delete().eq("creator_id", creatorId).in("content_id", agreed.slice(i, i + 200));
}

export async function saveItems(sb: SupabaseClient, creatorId: string, platform: string, items: ReadItem[] | undefined, clean: (s: string) => string) {
  if (!items?.length || !(await dbFeatures(sb)).items) return;
  for (let i = 0; i < items.length; i += 500) {
    const { error } = await sb.from("content_items").upsert(items.slice(i, i + 500).map((x) => ({ creator_id: creatorId, platform, content_id: x.contentId, url: x.url, published_at: x.publishedAt || null, body: clean(x.text), kind: x.kind, metric: x.metric, read_at: new Date().toISOString() })), { onConflict: "creator_id,content_id" });
    if (error) { log("caption save failed", error.message); return; }
  }
}

/** A name the scanner is not sure of: "Acme (?)", or a paid post whose brand it could not read. */
export const isUnsure = (brand: string) => /\(\?\)\s*$|^\(unknown/.test(brand);
/** What people have settled for one creator. Pairs are "brandId|contentId". */
export interface Decisions {
  /** Brands a person said yes to. */
  confirmed: Set<string>;
  confirmedPosts: Set<string>; refusedPosts: Set<string>;
  /** Every brand on file for a post somebody has judged, and those of them that still wait for a person. */
  stored: Set<string>; waiting: Set<string>;
}
export const NO_DECISIONS: Decisions = { confirmed: new Set(), confirmedPosts: new Set(), refusedPosts: new Set(), stored: new Set(), waiting: new Set() };
export async function readDecisions(sb: SupabaseClient, creatorId: string): Promise<Decisions> {
  const d: Decisions = { confirmed: new Set(), confirmedPosts: new Set(), refusedPosts: new Set(), stored: new Set(), waiting: new Set() };
  const read = () => allRows<{ content_id: string; brand_id: string; status: string }>((a, b) => sb.from("partnerships").select("content_id,brand_id,status").eq("creator_id", creatorId).or("status.eq.confirmed,status_reason.eq.reviewed-not-a-deal").order("id").range(a, b) as any);
  let rows; try { rows = await read().catch(() => read()); }
  catch (e: any) { if (!missingColumn(String(e?.message || e))) throw e; forgetFeatures(); return NO_DECISIONS; }      // migration 0079 was rolled back while this worker was running
  for (const r of rows) if (r.status === "confirmed") { d.confirmed.add(`${r.brand_id}|${r.content_id}`); d.confirmedPosts.add(r.content_id); } else d.refusedPosts.add(r.content_id);
  for (const p of d.confirmedPosts) d.refusedPosts.delete(p);
  const judged = [...d.confirmedPosts, ...d.refusedPosts];
  for (let i = 0; i < judged.length; i += 100) {
    const part = await allRows<{ brand_id: string; content_id: string; status: string; needs_review: boolean }>((a, b) => sb.from("partnerships").select("brand_id,content_id,status,needs_review").eq("creator_id", creatorId).in("content_id", judged.slice(i, i + 100)).order("id").range(a, b) as any);
    for (const r of part) { const k = `${r.brand_id}|${r.content_id}`; d.stored.add(k); if (r.needs_review && r.status === "auto") d.waiting.add(k); }
  }
  return d;
}
/**
 * Posts a person has judged stay judged. An unsure reading of one is dropped: on Instagram whatever it names, because a post
 * is one deal; on YouTube only when that brand is already on file for the video, because a video can carry several sponsors.
 * A brand the reader is sure of, on a post a person called "not a deal", goes to a person first and waits until they have looked.
 */
export function respectDecisions<T extends { contentId: string; brand: string; review?: boolean; signalType?: string }>(rows: T[], d: Decisions, brandId: (r: T) => string | undefined, severalPerPost = false): T[] {
  if (!d.confirmedPosts.size && !d.refusedPosts.size) return rows;
  const out: T[] = [];
  for (const r of rows) {
    const refused = d.refusedPosts.has(r.contentId), key = `${brandId(r)}|${r.contentId}`, settled = d.stored.has(key) && !d.waiting.has(key);
    if (!refused && !d.confirmedPosts.has(r.contentId)) out.push(r);
    else if (!refused && r.review && isMarkedPaid(r.signalType)) out.push({ ...r, review: false });      // somebody has said who paid for this video: this one is a code or a gift, no more
    else if (r.review || isUnsure(r.brand)) { if (severalPerPost && !settled && !/^\(unknown/.test(r.brand)) out.push(r); }
    else out.push(refused && !settled ? { ...r, review: true } : r);
  }
  return out;
}

export interface StoredRow { id: string; brand_id: string; content_id: string; status: string; status_reason: string | null; detector?: string | null; signal_type?: string | null }
/**
 * Which stored rows this scan contradicts, and which it brings back. Only posts that were read again count: a row
 * for a post the scan did not reach is left alone. Rows a person confirmed or rejected are never touched, and a deal
 * Instagram's own label proved is not taken back by a scan that did not ask for the labels.
 */
export function staleRows(stored: StoredRow[], readIds: Iterable<string>, found: Iterable<string>, labelsRead = false): { retire: string[]; restore: string[] } {
  const read = new Set(readIds), hit = new Set(found);
  const retire: string[] = [], restore: string[] = [];
  for (const r of stored) {
    if (!read.has(r.content_id)) continue;
    const again = hit.has(`${r.brand_id}|${r.content_id}`);
    if (!again && r.status === "auto" && (labelsRead || !/Instagram label/i.test(String(r.signal_type || "")))) retire.push(r.id);
    if (again && r.status === "rejected" && String(r.status_reason || "").startsWith("superseded")) restore.push(r.id);
  }
  return { retire, restore };
}

/** `held`: rows it left alone because too many would have gone at once. */
export async function supersede(sb: SupabaseClient, creatorId: string, detector: string, readIds: string[] | undefined, found: Iterable<string>, labelsRead = false): Promise<{ retired: number; restored: number; held: number }> {
  if (!readIds?.length || !(await dbFeatures(sb)).relationship) return { retired: 0, restored: 0, held: 0 };
  const stored = await allRows<StoredRow>((a, b) => sb.from("partnerships").select("id,brand_id,content_id,status,status_reason,detector,signal_type").eq("creator_id", creatorId).order("id").range(a, b) as any);
  const hits = [...found];
  const { retire, restore } = staleRows(stored, readIds, hits, labelsRead);
  // The same detector reading the same posts should agree with itself. When it takes back more than a tenth of its own rows,
  // or finds nothing at all where there was a long history, the read went wrong, not the history.
  const auto = stored.filter((r) => r.status === "auto"), gone = new Set(retire), own = auto.filter((r) => r.detector === detector), ownGone = own.filter((r) => gone.has(r.id)).length;
  if (ownGone > Math.max(5, own.length * 0.1) || (hits.length === 0 && retire.length >= 40)) { log("supersede skipped: too many rows at once", creatorId, retire.length); return { retired: 0, restored: 0, held: retire.length }; }
  const reason = `superseded:${detector}:${new Date().toISOString().slice(0, 10)}`;
  for (let i = 0; i < retire.length; i += 200) await sb.from("partnerships").update({ status: "rejected", status_reason: reason }).in("id", retire.slice(i, i + 200)).eq("status", "auto");
  for (let i = 0; i < restore.length; i += 200) await sb.from("partnerships").update({ status: "auto", status_reason: null }).in("id", restore.slice(i, i + 200)).eq("status", "rejected").like("status_reason", "superseded%");      // not one a person has just rejected
  return { retired: retire.length, restored: restore.length, held: 0 };
}
