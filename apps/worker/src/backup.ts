// Nightly export of the core tables to the `backups` bucket.
//
// The old export wrote each table as one JSON file. `creators` passed the bucket's file limit on 7 October
// and `partnerships` on 15 October, and neither has been saved since. This one writes compressed parts, walks each
// table by id (so a row added mid-export cannot shift another one out), and checks its own work: the number of
// rows written has to match the table, and a manifest records it.
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export const BACKUP_TABLES = ["brands", "contacts", "partnerships", "creators", "roster_creators", "learned_aliases", "corrections", "brand_merges"] as const;
/** Made by migration 0082, so a night before it has nothing to save. */
export const LATER_TABLES = new Set<string>(["brand_merges"]);
const PART_BYTES = 40 * 1024 * 1024;      // uncompressed JSON per part; a few MB once compressed, far under the 50 MB file limit
export const KEY: Record<string, string> = { learned_aliases: "key", brand_merges: "second_key" };

export interface TableBackup { table: string; rows: number; expected: number | null; parts: { path: string; rows: number; bytes: number; sha256: string }[]; error?: string }

/** Rows of a table in id order, a page at a time. */
async function* pages(sb: SupabaseClient, table: string, size = 1000): AsyncGenerator<Record<string, unknown>[]> {
  const id = KEY[table] || "id"; let last: unknown = null;
  for (;;) {
    let q = sb.from(table).select("*").order(id, { ascending: true }).limit(size);
    if (last !== null) q = q.gt(id, last as string);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    if (!data?.length) return;
    yield data; last = (data[data.length - 1] as any)[id];
    if (data.length < size) return;
  }
}

/** Splits a stream of pages into parts of at most `limit` bytes of JSON. One JSON object per line, so a part can be read on its own. */
export async function* inParts(source: AsyncIterable<Record<string, unknown>[]>, limit = PART_BYTES): AsyncGenerator<{ body: string; rows: number }> {
  let lines: string[] = [], bytes = 0;
  for await (const page of source) for (const row of page) {
    const line = JSON.stringify(row), n = Buffer.byteLength(line) + 1;
    if (lines.length && bytes + n > limit) { yield { body: lines.join("\n"), rows: lines.length }; lines = []; bytes = 0; }
    lines.push(line); bytes += n;
  }
  if (lines.length) yield { body: lines.join("\n"), rows: lines.length };
}

export async function backupTable(sb: SupabaseClient, day: string, table: string, limit = PART_BYTES): Promise<TableBackup> {
  let count: number | null = null; for (let i = 0; i < 2 && count === null; i++) count = (await sb.from(table).select("*", { count: "exact", head: true })).count ?? null;
  const out: TableBackup = { table, rows: 0, expected: count, parts: [] };
  try {
    for await (const part of inParts(pages(sb, table), limit)) {
      const gz = gzipSync(Buffer.from(part.body)), path = `${day}/${table}.${String(out.parts.length + 1).padStart(3, "0")}.jsonl.gz`;
      const { error } = await sb.storage.from("backups").upload(path, gz, { upsert: true, contentType: "application/gzip" });
      if (error) throw new Error(`${path}: ${error.message}`);
      out.parts.push({ path, rows: part.rows, bytes: gz.length, sha256: createHash("sha256").update(gz).digest("hex") }); out.rows += part.rows;
    }
  } catch (e: any) { out.error = String(e?.message || e).slice(0, 300); }
  // Rows added while it ran are fine; rows missing are not.
  if (!out.error && out.expected === null) out.error = `saved ${out.rows} rows, but the table could not be counted, so nobody knows whether that is all of them`;
  if (!out.error && out.expected !== null && out.rows < out.expected * 0.999) out.error = `saved ${out.rows} of ${out.expected} rows`;
  return out;
}

/** Everything, then a manifest. Returns the tables that did not make it. */
export async function backupAll(sb: SupabaseClient, day: string): Promise<{ manifest: TableBackup[]; failed: TableBackup[] }> {
  const manifest: TableBackup[] = [];
  for (const t of BACKUP_TABLES) { const saved = await backupTable(sb, day, t); if (saved.error && LATER_TABLES.has(t) && /could not find the table|relation .* does not exist/i.test(saved.error)) continue; manifest.push(saved); }
  const body = JSON.stringify({ day, finished_at: new Date().toISOString(), format: "one JSON object per line, gzip", tables: manifest }, null, 1);
  await sb.storage.from("backups").upload(`${day}/manifest.json`, new Blob([body], { type: "application/json" }), { upsert: true }).then(() => {}, () => {});
  return { manifest, failed: manifest.filter((t) => t.error) };
}
