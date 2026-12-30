// Reads one night's backup back. A backup nobody has read is a hope.
//
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npx tsx scripts/restore-backup.mts 2026-12-29
//       checks every file against the night's manifest: it is there, unchanged, and holds the rows it should. Writes nothing.
//   … scripts/restore-backup.mts 2026-12-29 --into http://localhost:54321 --key <service key> [--tables brands,creators]
//       copies the rows into another database, for instance the local copy from dev/up.sh. Rows with the same id are replaced.
//
// Any address that is not on this machine, and the one the backup came from, is refused unless --overwrite <its host name> is given as
// well. People's accounts are not in the backup: where the other database does not have the person, "who scanned this" is left empty, and
// roster entries, which need an owner, are skipped. To bring back a single table in production, copy it into a local database first and
// look at it. To bring back everything, use Supabase's own daily backup (Database > Backups in its dashboard, kept for seven days on the
// Pro plan): it holds every table, this one eight.
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";
import { BACKUP_TABLES, KEY, LATER_TABLES, type TableBackup } from "../apps/worker/src/backup";

/** Columns that point at a person's account. An owner is required: without one the row cannot exist. */
const PEOPLE: Record<string, string[]> = { creators: ["first_scanned_by"], contacts: ["found_by"], corrections: ["user_id"], partnerships: ["reviewed_by"], roster_creators: ["creator_user_id", "manager_id"] }, OWNER: Record<string, string> = { roster_creators: "user_id" };

const stop = (m: string): never => { console.error(m); process.exit(1); };
const args = process.argv.slice(2), day = args.find((a) => /^\d{4}-\d\d-\d\d$/.test(a)), value = (k: string) => { const i = args.indexOf(k); return i < 0 ? undefined : args[i + 1]; };
const from = process.env.SUPABASE_URL || "", key = process.env.SUPABASE_SERVICE_ROLE_KEY || "", into = value("--into"), only = value("--tables")?.split(",").map((t) => t.trim()).filter(Boolean);
if (!day || !from || !key || (into && !value("--key"))) stop("usage: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npx tsx scripts/restore-backup.mts 2026-12-29 [--into <address> --key <service key> [--tables brands,creators]]");
const unknown = args.includes("--tables") ? (only?.length ? only.filter((t) => !(BACKUP_TABLES as readonly string[]).includes(t)) : ["(nothing)"]) : [];
if (unknown.length) stop(`${unknown.join(", ")}: not in the backup. It holds ${BACKUP_TABLES.join(", ")}.`);
if (into) {
  const to = new URL(into), src = new URL(from), here = (u: URL) => /^(?:localhost|127(?:\.\d+){3}|\[::1\]|0\.0\.0\.0)$|\.localhost$/.test(u.hostname), port = (u: URL) => u.port || (u.protocol === "https:" ? "443" : "80");
  const same = to.host === src.host || (here(to) && here(src) && port(to) === port(src));
  if ((same || !here(to)) && value("--overwrite") !== to.host) stop(`${to.host} is ${same ? "where this backup came from" : "not on this machine"}. Copy it into a local database, or add --overwrite ${to.host} if you mean it.`);
}

const source = createClient(from, key, { auth: { persistSession: false } }), target = into ? createClient(into, value("--key")!, { auth: { persistSession: false } }) : null;
const get = async (path: string) => { const { data, error } = await source.storage.from("backups").download(path); if (error || !data) throw new Error(`${path}: ${error?.message || "not there"}`); return Buffer.from(await data.arrayBuffer()); };
const manifest: { finished_at: string; tables: TableBackup[] } = JSON.parse((await get(`${day}/manifest.json`)).toString());
console.log(`Backup of ${day}, finished ${manifest.finished_at}`);

const people = new Set<string>();
if (target) for (let after = "";;) { let q = target.from("profiles").select("id").order("id").limit(1000); if (after) q = q.gt("id", after); const { data, error } = await q; if (error) stop(`The accounts in ${into} could not be read: ${error.message}`); for (const p of data!) people.add(p.id); if (data!.length < 1000) break; after = data![data!.length - 1].id; }

// Rows point at brands and creators, so those go in first.
const wanted = BACKUP_TABLES.filter((t) => !only || only.includes(t)), first = ["creators", "brands"], tables = manifest.tables.filter((t) => (wanted as string[]).includes(t.table)).sort((a, b) => first.indexOf(b.table) - first.indexOf(a.table));
let bad = 0;
for (const name of wanted) if (!manifest.tables.some((t) => t.table === name)) { if (LATER_TABLES.has(name)) console.log(`  --       ${name}: did not exist that night`); else { bad++; console.log(`  MISSING  ${name}: not in the manifest`); } }
for (const t of tables) try {
  if (t.error) throw new Error(`was not saved that night: ${t.error}`);
  if (t.expected === null) throw new Error(`${t.rows} rows, but the table was not counted that night, so nobody knows whether that is all of them`);
  let rows = 0, written = 0, emptied = 0, skipped = 0;
  for (const part of t.parts) {
    const gz = await get(part.path); if (createHash("sha256").update(gz).digest("hex") !== part.sha256) throw new Error(`${part.path} is not the file that was written`);
    let list = gunzipSync(gz).toString().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>); if (list.length !== part.rows) throw new Error(`${part.path} holds ${list.length} rows, not ${part.rows}`);
    rows += list.length; if (!target) continue;
    const owner = OWNER[t.table]; if (owner) { const n = list.length; list = list.filter((r) => people.has(String(r[owner]))); skipped += n - list.length; }
    for (const col of PEOPLE[t.table] || []) for (const r of list) if (r[col] && !people.has(String(r[col]))) { r[col] = null; emptied++; }
    for (let i = 0; i < list.length; i += 500) { const { error } = await target.from(t.table).upsert(list.slice(i, i + 500), { onConflict: KEY[t.table] || "id" }); if (error) throw new Error(`stopped after ${written} rows: ${error.message}`); written += Math.min(500, list.length - i); }
  }
  if (rows !== t.rows) throw new Error(`${rows} rows, but the manifest says ${t.rows}`);
  console.log(`  ok       ${t.table}: ${rows} rows in ${t.parts.length} file${t.parts.length === 1 ? "" : "s"}${target ? `, ${written} copied` : ""}${emptied ? `, ${emptied} without the person who added them` : ""}${skipped ? `, ${skipped} skipped because their owner has no account there` : ""}`);
} catch (e) { bad++; console.log(`  FAILED   ${t.table}: ${(e as Error).message}`); }
console.log(bad ? `${bad} of ${wanted.length} tables cannot be relied on.` : target ? `Copied ${tables.length} of the ${BACKUP_TABLES.length} tables.` : only ? `The files of ${tables.length} of the ${BACKUP_TABLES.length} tables are there and whole.` : "Every file is there and whole.");
process.exit(bad ? 1 : 0);
