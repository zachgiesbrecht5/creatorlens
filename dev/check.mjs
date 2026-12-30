// The whole path on the local copy: scan, let a person decide, compare the detectors, switch, undo, roll the database back.
// Run dev/up.sh first. Empties the local database; refuses to run against anything that is not localhost.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { ADMIN, ANON, SERVICE, cookieFor } from "./keys.mjs";

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, ".."), URL_ = `http://localhost:${process.env.GATEWAY_PORT || 54321}`, PORT = process.env.SITE_PORT || "3199", SITE = `http://localhost:${PORT}`;
const DIR = process.env.SPONSORPRINT_DEV_DIR || "/var/tmp/sponsorprint-dev", tmp = mkdtempSync(join(tmpdir(), "sp-check-"));
const sb = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const psql = (args) => { const r = spawnSync("psql", ["-q", "-h", DIR, "-p", process.env.PG_PORT || "55433", "-U", "postgres", "-d", "sponsorprint", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8" }); if (r.status) throw new Error(r.stderr); return r.stdout; };
const file = (p) => psql(["-f", join(ROOT, p)]), reload = async () => { psql(["-c", "notify pgrst, 'reload schema'"]); await new Promise((r) => setTimeout(r, 700)); };
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

let passed = 0, failed = 0;
const ok = (what, yes, seen) => { if (yes) passed++; else failed++; console.log(`  ${yes ? "ok  " : "FAIL"} ${what}${yes || seen === undefined ? "" : `\n       saw: ${JSON.stringify(seen)}`}`); };
const step = (t) => console.log(`\n${t}`);

/** The shell's own settings, without a key, token or address that could reach something real. */
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/PROXY|ANTHROPIC|SUPABASE|_KEY$|TOKEN|SECRET|WEBHOOK/i.test(k)));

/** Queue one scan per creator, run the real worker until the queue is empty, stop it. With `after`, the worker has been idle that long before they are queued; `scan.began` is how long the last one then waited. */
async function scan(env = {}, handles = [["instagram", "demo.kitchen.sp"], ["instagram", "demo.trail.sp"], ["youtube", "demobenchsp"]], after = 0) {
  const queue = async () => must(await sb.from("scan_jobs").insert(handles.map(([platform, handle, source]) => ({ platform, handle, priority: 1, source: source || null })))); if (!after) await queue();
  let out = "";
  const p = spawn("node", ["--import", "tsx", "--import", join(HERE, "platforms.mjs"), "src/index.ts"], { cwd: join(ROOT, "apps/worker"), env: { ...CLEAN, SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE, YT_API_KEY: "local", IG_SCANS_PER_HOUR: "9999", ...env } });
  p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; }); let gone = false; p.on("exit", () => { gone = true; });
  if (after) { await new Promise((r) => setTimeout(r, after)); await queue(); }
  const t0 = Date.now(); let open = 1; scan.began = 0;
  while (Date.now() - t0 < 90e3 && !gone) { await new Promise((r) => setTimeout(r, 400)); if (after && !scan.began && !(await sb.from("scan_jobs").select("id", { count: "exact", head: true }).eq("status", "queued")).count) scan.began = Date.now() - t0; open = (await sb.from("scan_jobs").select("id", { count: "exact", head: true }).in("status", ["queued", "running", "rate_limited"])).count ?? 1; if (!open) break; }
  await new Promise((r) => setTimeout(r, 1200)); p.kill("SIGTERM"); await new Promise((r) => { if (gone) r(); else p.on("exit", r); });
  if (open) { console.log(out.split("\n").slice(-25).join("\n")); throw new Error("the scans did not finish"); }
  return out;
}
const rows = async (reviewed = true) => must(await sb.from("partnerships").select(`id,creator_id,brand_id,content_id,status,confidence_label,signal_type${reviewed ? ",needs_review,status_reason,detector,sources" : ""},brands(name,key,is_junk),creators!partnerships_creator_id_fkey(handle)`).order("id"));
const show = (r) => `${r.creators.handle}/${r.content_id.split("_").pop()} ${r.brands.name.replace(/\s+/g, " ")} [${r.confidence_label}] ${r.status}`;
const at = (list, handle, n) => list.filter((r) => r.creators.handle === handle && r.content_id.endsWith(`_${n}`));
const jobsFailed = async () => (await sb.from("scan_jobs").select("id", { count: "exact", head: true }).eq("status", "failed")).count;

// ── a clean start ──
if (!/^http:\/\/localhost:/.test(URL_)) throw new Error("this only runs against localhost");
psql(["-c", "truncate partnerships, brands, brand_merges, brand_merge_log, creators, scan_jobs, learned_aliases, ig_connections, alerts, heartbeats, detector_shadow, content_items, house_quota, model_spend, performance_snapshots, creator_access cascade; delete from auth.users; delete from snapshots;"]);
psql(["-c", `insert into auth.users (id, email) values ('${ADMIN.id}', '${ADMIN.email}'); insert into profiles (id, email, plan) values ('${ADMIN.id}', '${ADMIN.email}', 'admin') on conflict (id) do update set plan = 'admin'; insert into orgs (name, is_house) select 'House', true where not exists (select 1 from orgs where is_house); update profiles set org_id = (select id from orgs where is_house limit 1) where id = '${ADMIN.id}'; insert into ig_connections (ig_user_id, ig_username, access_token, is_house) values ('1', 'house.one', 'local', true); insert into snapshots (day, counts) values (current_date, '{}'), (current_date + 1, '{}');`]);

step("1. The worker as it would be deployed, no switches");
await scan(); let r = await rows();
ok("all three scans finished", (await jobsFailed()) === 0 && r.length > 0, r.map(show));
const cov = Object.fromEntries(must(await sb.from("creators").select("handle,coverage")).map((c) => [c.handle, c.coverage]));
ok("the 260-post account says it stopped at 250", cov["demo.kitchen.sp"]?.stopped === "post_limit" && cov["demo.kitchen.sp"].read === 250 && cov["demo.kitchen.sp"].total === 260, cov["demo.kitchen.sp"]);
ok("the 40-post account says it was read to the end", cov["demo.trail.sp"]?.stopped === "end", cov["demo.trail.sp"]);
ok("the channel says it read the whole window", cov.demobenchsp?.stopped === "window" || cov.demobenchsp?.stopped === "end", cov.demobenchsp);
ok("a paid post with no brand waits for a person", at(r, "demo.kitchen.sp", 1).some((x) => x.needs_review), at(r, "demo.kitchen.sp", 1).map(show));
const first = r.map(show).sort();

// ── the site ──
/** Built, and built for this address: a build made for production would be asked for pages here and read from production. */
const here = (dir) => readdirSync(dir, { withFileTypes: true }).some((e) => (e.isDirectory() ? here(join(dir, e.name)) : /\.js$/.test(e.name) && readFileSync(join(dir, e.name), "utf8").includes(URL_)));
const built = existsSync(join(ROOT, "apps/web/.next/BUILD_ID")) && here(join(ROOT, "apps/web/.next/static")); let site = null; const cookie = cookieFor(ADMIN);
const open = async (path, signedIn = true) => (await fetch(SITE + path, { headers: signedIn ? { cookie } : {}, redirect: signedIn ? "follow" : "manual" }));
const say = async (path, body) => { const res = await fetch(SITE + path, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: res.status, ...(await res.json().catch(() => ({}))) }; };
const startSite = async (env = {}) => { site = spawn("node", [join(ROOT, "node_modules/next/dist/bin/next"), "start", "-p", PORT, "-H", "127.0.0.1"], { cwd: join(ROOT, "apps/web"), detached: true, env: { ...CLEAN, NEXT_PUBLIC_SUPABASE_URL: URL_, NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, NEXT_PUBLIC_SITE_URL: SITE, ...env } }); let log = ""; site.stderr.on("data", (d) => { log += d; }); site.stdout.on("data", (d) => { log += d; }); for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 300)); if (await fetch(SITE + "/privacy").then(() => true, () => false)) break; } return () => log; };
const stopSite = () => { if (site) { try { process.kill(-site.pid, "SIGTERM"); } catch { /* gone */ } site = null; } };
process.on("exit", stopSite);
const kitchen = must(await sb.from("creators").select("id").eq("handle", "demo.kitchen.sp").single()).id;
if (built) {
  step("2. The site on this database");
  const log = await startSite();
  for (const [path, signedIn] of [["/p/instagram/demo.kitchen.sp", false], ["/p/youtube/demobenchsp", false], ["/c/instagram/demo.kitchen.sp", true], ["/c/youtube/demobenchsp", true], ["/queue", true], ["/brands", true], ["/reports", true], ["/settings", true], ["/api/og/print?platform=instagram&handle=demo.kitchen.sp", false], ["/api/print/pdf?platform=instagram&handle=demo.kitchen.sp", true]]) {
    const res = await open(path, signedIn), body = Buffer.from(await res.arrayBuffer()); ok(`${path} opens`, res.status === 200 && body.length > 500, { status: res.status, to: res.headers.get("location"), log: log().slice(-300) });
    if (path.startsWith("/p/instagram")) ok("  and says how much was read", /latest 250 posts/i.test(body.toString()), body.toString().match(/Read[^<]{0,80}/)?.[0]);
  }
  ok("a signed-out visitor cannot open the review list", [302, 303, 307, 308].includes((await open("/queue", false)).status));

  step("3. A person decides");
  const unsure = at(r, "demo.kitchen.sp", 1).find((x) => x.needs_review), other = at(r, "demo.kitchen.sp", 4).find((x) => x.needs_review);
  psql(["-c", "insert into brands (key, name, is_junk) values ('quietmark', 'Quietmark', true) on conflict (key) do update set is_junk = true, review_reason = null"]);
  const hid = await say("/api/review", { kind: "deal", id: unsure?.id, action: "name", brand: "Quietmark" }), quiet = must(await sb.from("brands").select("is_junk,review_reason").eq("key", "quietmark").single());
  ok("naming a hidden brand asks a person first instead of showing it on every print", hid.ok && /hidden/.test(hid.note || "") && quiet.is_junk && !!quiet.review_reason, { hid, quiet });
  ok("naming the brand on an unsure post", (await say("/api/review", { kind: "deal", id: unsure?.id, action: "name", brand: "Hearthwell" })).ok, unsure && show(unsure));
  psql(["-c", "delete from brands where key = 'quietmark'"]);
  ok("calling another post not a deal", (await say("/api/review", { kind: "deal", id: other?.id, action: "reject" })).ok, at(r, "demo.kitchen.sp", 4).map(show));
  await scan(); r = await rows();
  ok("a re-scan keeps the named brand", at(r, "demo.kitchen.sp", 1).filter((x) => x.status !== "rejected").map((x) => x.brands.name).join() === "Hearthwell", at(r, "demo.kitchen.sp", 1).map(show));
  ok("and does not bring back the post that was refused", at(r, "demo.kitchen.sp", 4).every((x) => x.status === "rejected"), at(r, "demo.kitchen.sp", 4).map(show));
}

step("4. Side by side");
const before = (await rows()).map(show).sort(); await scan({ IG_DETECTOR: "shadow", YT_DETECTOR: "shadow" });
ok("prints do not change", JSON.stringify((await rows()).map(show).sort()) === JSON.stringify(before));
let sh = must(await sb.from("detector_shadow").select("*").order("id")); ok("differences are listed", sh.length > 0, sh.length);
if (site) { ok("a verdict is saved", (await say("/api/review", { kind: "shadow", id: sh[0].id, verdict: "v2" })).ok); await scan({ IG_DETECTOR: "shadow", YT_DETECTOR: "shadow" }); sh = must(await sb.from("detector_shadow").select("*").eq("id", sh[0].id)); ok("and kept while both readings stay the same", sh[0]?.verdict === "v2", sh[0]); }

step("5. The new detectors, retiring what they no longer support, keeping captions");
const NEW = { IG_DETECTOR: "v2", YT_DETECTOR: "v2", SUPERSEDE_STALE: "on", STORE_CAPTIONS: "on" };
await scan(NEW); r = await rows(); const live = r.filter((x) => x.status !== "rejected");
ok("scans finished", (await jobsFailed()) === 0);
ok("the commissioned film is found", at(live, "demo.trail.sp", 0).length === 1, live.map(show));
ok("the crew are not sponsors", at(live, "demo.trail.sp", 1).length === 0, at(live, "demo.trail.sp", 1).map(show));
ok("YouTube's own paid setting is used", at(live, "demobenchsp", 2).some((x) => x.needs_review), at(live, "demobenchsp", 2).map(show));
const lamp = () => rows().then((all) => at(all, "demobenchsp", 3).find((x) => x.status !== "rejected")), asked = await lamp();
ok("a code on a video marked as paid stays a code, and a person is asked who paid", asked?.brands.key === "lumenko" && asked.needs_review && /marked as paid$/.test(asked.signal_type), asked && [show(asked), asked.signal_type]);
if (site) {
  const only = await say("/api/review", { kind: "deal", id: asked?.id, action: "plain" }); await scan(NEW, [["youtube", "demobenchsp"]]); const kept = await lamp();
  ok("\"only a code\" is remembered at the next scan", only.ok && kept?.status === "confirmed" && !kept.needs_review && kept.confidence_label === "Medium", kept && [show(kept), kept.signal_type]);
  psql(["-c", `update partnerships set status = 'auto', status_reason = null, reviewed_by = null, reviewed_at = null, needs_review = true where id = '${asked.id}'`]);
}
if (site) { ok("a person's answer still stands", at(live, "demo.kitchen.sp", 1).map((x) => x.brands.name).join() === "Hearthwell", at(live, "demo.kitchen.sp", 1).map(show)); ok("and so does their no", at(live, "demo.kitchen.sp", 4).length === 0, at(live, "demo.kitchen.sp", 4).map(show)); }
ok("captions are kept for Instagram", (await sb.from("content_items").select("content_id", { count: "exact", head: true }).eq("platform", "instagram")).count === 290);
ok("every retired row says why", r.filter((x) => x.status === "rejected").every((x) => /^(superseded|reviewed)/.test(x.status_reason || "")), r.filter((x) => x.status === "rejected").map((x) => [show(x), x.status_reason]));

step("6. Meta's paid-partnership labels");
await scan({ ...NEW, META_BRANDED_CONTENT_TOKEN: "local", LABELS: "on" }, [["instagram", "demo.kitchen.sp"]]);
const labelled = async () => at(await rows(), "demo.kitchen.sp", 5).filter((x) => x.status !== "rejected" && /Instagram label/.test(x.signal_type));
ok("a labelled post with no telling words is confirmed", (await labelled()).length === 1, at(await rows(), "demo.kitchen.sp", 5).map(show));
await scan({ ...NEW, META_BRANDED_CONTENT_TOKEN: "local", LABELS: "down" }, [["instagram", "demo.kitchen.sp"], ["instagram", "demo.trail.sp"]]);
ok("it stays when the library does not answer", (await labelled()).length === 1); ok("and one alert is raised, not one per scan", (await sb.from("alerts").select("id", { count: "exact", head: true }).ilike("message", "%label source%")).count === 1);

step("6b. Reading further back");
await scan({ ...NEW, IG_DEEP_POSTS: "1000" }, [["instagram", "demo.kitchen.sp"]]); const deep = must(await sb.from("creators").select("coverage").eq("handle", "demo.kitchen.sp").single()).coverage;
ok("all 260 posts are read, and the print says so", deep.read === 260 && deep.stopped === "end", deep);

step("6c. Two records, one company");
psql(["-c", "insert into brands (key, name) values ('brightco', 'Bright Co') on conflict (key) do nothing; insert into brand_merges (second_key, main_key) values ('brightledger', 'brightco') on conflict do nothing;"]);
await scan(NEW, [["youtube", "demobenchsp"]]); const filed = at(await rows(), "demobenchsp", 0).filter((x) => x.status !== "rejected");
ok("a second name is filed under the main record", filed.length === 1 && filed[0].brands.name === "Bright Co", filed.map(show));
psql(["-c", "delete from brand_merges"]);
if (site) { const post = at(await rows(), "demo.kitchen.sp", 1).find((x) => x.status === "confirmed"); psql(["-c", "insert into brand_merges (second_key, main_key) values ('hearthwellusa', 'hearthwell')"]); await say("/api/review", { kind: "deal", id: post?.id, action: "name", brand: "Hearthwell USA" }); ok("and so is a second name typed on the review list", at(await rows(), "demo.kitchen.sp", 1).filter((x) => x.status !== "rejected").map((x) => x.brands.key).join() === "hearthwell", at(await rows(), "demo.kitchen.sp", 1).map(show)); psql(["-c", "delete from brand_merges"]); }

step("6d. A sponsor without a website");
psql(["-c", "insert into brands (key, name, site_status, creator_count, deal_count) values ('nosite', 'Nosite', 'dead', 3, 9), ('scrapofcaption', 'Scrap of caption', 'dead', 1, 1)"]);
const listed = must(await sb.from("brand_leaderboard_v").select("key").in("key", ["nosite", "scrapofcaption"])).map((x) => x.key).join(); ok("two paying creators keep it in the brand index", listed === "nosite", listed);
psql(["-c", "delete from brands where key in ('nosite', 'scrapofcaption')"]);
if (site) { const id = at(await rows(), "demobenchsp", 0).find((x) => x.status !== "rejected").brand_id; psql(["-c", `update brands set site_status = 'dead' where id = '${id}'; select refresh_brand_wall()`]); await new Promise((r) => setTimeout(r, 400)); const html = await (await open("/c/youtube/demobenchsp")).text(); ok("and a post that names it as the sponsor keeps it on the print", html.includes(`id="row-${id}"`)); psql(["-c", `update brands set site_status = 'ok' where id = '${id}'; select refresh_brand_wall()`]); }

psql(["-c", "insert into brands (key, name, site_status, site_checked_at, deal_count) select 'quietsite' || n, 'Quietsite ' || n, 'dead', now() - interval '40 days', 3 from generate_series(1, 6) n"]);
const calls = join(tmp, "calls"); await scan({ SLOW_SITES: "on", CALLS: calls }, [["instagram", "demo.trail.sp"]], 15e3); const looked = existsSync(calls) && /quietsite/.test(readFileSync(calls, "utf8"));
ok("old websites are looked up again, and a scan does not wait for one that never answers", looked && scan.began > 0 && scan.began < 6e3, { looked, began: scan.began });
psql(["-c", "delete from brands where key like 'quietsite%'"]);

step("7. Back to the old detectors");
await scan({ SUPERSEDE_STALE: "on" });
psql(["-c", readFileSync(join(ROOT, "ROLLOUT.md"), "utf8").match(/`(update partnerships set status = 'rejected', status_reason = 'superseded:label'[^`]+)`/)[1]]);      // the statement the rollout notes give for rows known only from a label
r = await rows();
const back = r.filter((x) => x.status !== "rejected").map(show).sort(), wanted = (site ? before : first).filter((x) => !x.endsWith(" rejected"));
ok("prints are what they were before the switch", JSON.stringify(back) === JSON.stringify(wanted), { extra: back.filter((x) => !wanted.includes(x)), missing: wanted.filter((x) => !back.includes(x)) });

step("8. The database is rolled back while the new worker runs");
stopSite(); for (const f of ["0083_brand_index_without_website", "0082_brand_merges", "0080_scan_evidence", "0079_relationship_review", "0078_scan_coverage"]) file(`supabase/rollbacks/${f}.sql`); await reload();
await scan({ IG_DETECTOR: "v2", YT_DETECTOR: "v2" }); ok("scans still finish", (await jobsFailed()) === 0); ok("and rows are saved", (await rows(false)).length > 0);
psql(["-c", "alter default privileges in schema public revoke all on tables from anon, authenticated, service_role; alter default privileges in schema public revoke all on functions from anon, authenticated, service_role"]);      // since 30 Oct 2026 Supabase opens nothing by itself: the migrations have to say it
for (const f of ["0078_scan_coverage", "0079_relationship_review", "0080_scan_evidence", "0082_brand_merges", "0083_brand_index_without_website"]) file(`supabase/migrations/${f}.sql`); await reload();
{ const [items, diffs, pairs] = await Promise.all(["content_items", "detector_shadow", "brand_merges"].map((t) => sb.from(t).select("*", { count: "exact", head: true }))), call = await sb.rpc("merge_brands", { p_second: "x", p_main: "y" }), anon = createClient(URL_, ANON, { auth: { persistSession: false } }), shut = await anon.rpc("merge_brands", { p_second: "x", p_main: "y" });
  ok("the server can use every new table and function, a visitor none", ![items, diffs, pairs, call].some((x) => x.error) && !!shut.error && !!(await anon.from("detector_shadow").select("id").limit(1)).error, [items.error, diffs.error, pairs.error, call.error, shut.error]); }
await scan(); ok("the migrations go back in", (await rows()).length > 0 && (await jobsFailed()) === 0);

step("9. The one-off repair scripts, on the real schema");
const keys = (f, open, close) => [...readFileSync(join(ROOT, "supabase/ops", f), "utf8").split(open)[1].split(close)[0].matchAll(/'([a-z0-9]+)'/g)].map((m) => m[1]);
writeFileSync(join(tmp, "seed.sql"), keys("01-restore-real-sponsors.sql", "array[", "])").map((k) => `insert into brands (key, name, is_junk) values ('${k}', '${k}', true) on conflict (key) do update set is_junk = true;`).join("\n") + "\ninsert into brands (key, name) values ('lego', 'LEGO  (?)') on conflict (key) do update set name = excluded.name;\nupdate creators set category = 'Guess', classified_at = '2026-12-20' where handle = 'demo.trail.sp';" +
  "\ninsert into brands (key, name) values ('demco', 'Demco'), ('demcoproducts', 'Demcoproducts') on conflict (key) do nothing;\ninsert into partnerships (creator_id, brand_id, platform, content_id, confidence_score, confidence_label, signal_type) select c.id, b.id, 'youtube', v.post, 8, 'High', 'Explicit Sponsorship' from creators c, brands b, (values ('merge_a', 'demco'), ('merge_a', 'demcoproducts'), ('merge_b', 'demcoproducts')) v(post, key) where c.handle = 'demobenchsp' and b.key = v.key;" +
  "\ninsert into brands (key, name, is_self_brand, website, site_status) values ('coach', 'Coach', true, 'https://example.com', 'ok') on conflict (key) do update set is_self_brand = true;\ninsert into partnerships (creator_id, brand_id, platform, content_id, confidence_score, confidence_label, signal_type, evidence) select c.id, b.id, 'instagram', v.post, 8, 'High', 'Paid - explicit', v.said from creators c, brands b, (values ('merge_c', 'so good #CoachPartner'), ('merge_d', '#stagecoach outfit #ad')) v(post, said) where c.handle = 'demo.trail.sp' and b.key = 'coach';\nselect recount_brands(array(select id from brands));");
psql(["-f", join(tmp, "seed.sql")]); const state = () => psql(["-Atc", "select key, name, is_junk, is_self_brand, deal_count, creator_count from brands order by key; select handle, category, classified_at from creators order by handle; select b.key, p.content_id, p.status, p.status_reason from partnerships p join brands b on b.id = p.brand_id where p.content_id like 'merge%' order by 2, 1; select second_key from brand_merges order by 1"]); const was = state();
const scripts = ["01-restore-real-sponsors", "02-refile-lanes", "03-unmark-known-names", "04-merge-second-records"];
for (const s of scripts) file(`supabase/ops/${s}.sql`);
ok("hidden sponsors are back, known names are clean, lanes wait for the model", (await sb.from("brands").select("id", { count: "exact", head: true }).eq("is_junk", true)).count === 0 && must(await sb.from("brands").select("name").eq("key", "lego").single()).name === "LEGO" && must(await sb.from("creators").select("classified_at").eq("handle", "demo.trail.sp").single()).classified_at === null);
const coach = must(await sb.from("brands").select("is_self_brand,deal_count").eq("key", "coach").single()); ok("a sponsor one creator's name happens to contain is shown again, without the post that only contained the word", coach.is_self_brand === false && coach.deal_count === 1, coach);
const merged = must(await sb.from("partnerships").select("content_id,status,brands(key)").like("content_id", "merge%")).filter((x) => x.status === "auto").map((x) => `${x.content_id} ${x.brands.key}`).sort().join();
ok("two records of one company are one", merged === "merge_a demco,merge_b demco,merge_c coach", merged);
for (const s of [...scripts].reverse()) file(`supabase/ops/${s}.undo.sql`); ok("and each one can be undone", state() === was, { was: was.split("\n").filter((x) => !state().includes(x)).slice(0, 5) });

step("10. The nightly backup can be read back");
const env = { ...CLEAN, SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: SERVICE }, node = (...a) => spawnSync("node", ["--import", "tsx", ...a], { cwd: ROOT, env, encoding: "utf8" });
const saved = node("--input-type=module", "-e", `import { createClient } from "@supabase/supabase-js"; import { backupAll } from "./apps/worker/src/backup.ts"; const { failed } = await backupAll(createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY), "2026-01-31"); if (failed.length) { console.error(JSON.stringify(failed)); process.exit(1); }`);
ok("the worker saves every table", saved.status === 0, saved.stderr.slice(-400));
const restore = (...a) => node("scripts/restore-backup.mts", "2026-01-31", ...a), said = (x) => `${x.stdout}${x.stderr}`.slice(-600), whole = restore();
ok("every file is there and whole", whole.status === 0 && /Every file is there and whole/.test(whole.stdout), said(whole));
ok("a table name that does not exist is refused, not passed", restore("--tables", "brand").status === 1 && /tables are there and whole/.test(restore("--tables", "brands").stdout));
const eight = ["brands", "contacts", "partnerships", "creators", "roster_creators", "learned_aliases", "corrections", "brand_merges"], by = { learned_aliases: "key", brand_merges: "second_key" }, prints = (hide = "") => psql(["-Atc", eight.map((t) => `select '${t}', count(*), md5(coalesce(string_agg((to_jsonb(t)${hide})::text, '|' order by ${by[t] || "id"}), '')) from ${t} t`).join(" union all ")]), full = prints();
ok("it will not write over its own source by accident, whatever that is called", [URL_, URL_.replace("localhost", "127.0.0.1")].every((u) => restore("--into", u, "--key", SERVICE).status === 1) && prints() === full);
ok("nor into another machine", /not on this machine/.test(restore("--into", "https://example.invalid", "--key", SERVICE).stderr));
const empty = () => psql(["-c", `truncate ${eight.join(", ")} cascade`]), put = () => restore("--into", URL_, "--key", SERVICE, "--overwrite", new URL(URL_).host); empty(); const back1 = put();
ok("emptied tables come back row for row", back1.status === 0 && prints() === full, { said: said(back1), was: full, now: prints() });
const scanned = Number(psql(["-Atc", `update creators set first_scanned_by = '${ADMIN.id}' where handle = 'demo.trail.sp'; select count(*) from creators where first_scanned_by is not null`]).trim()), named = " - 'first_scanned_by' - 'found_by' - 'user_id' - 'reviewed_by'", nameless = prints(named);
node("--input-type=module", "-e", `import { createClient } from "@supabase/supabase-js"; import { backupAll } from "./apps/worker/src/backup.ts"; await backupAll(createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY), "2026-01-31");`);
empty(); psql(["-c", "delete from auth.users"]); const fresh = put();      // a new local copy knows none of the people
ok("rows go into a database that does not know the people", scanned > 0 && fresh.status === 0 && /without the person who added them/.test(fresh.stdout) && prints(named) === nameless, said(fresh));
for (let i = 0; i < 3; i++) if (await fetch(`${URL_}/storage/v1/object/backups/2026-01-31/creators.001.jsonl.gz`, { method: "POST", headers: { authorization: `Bearer ${SERVICE}` }, body: "damaged" }).then((r) => r.ok, () => false)) break;      // the first try can meet a connection that closed while the commands above ran
const hurt = restore();
ok("a damaged file is noticed", hurt.status === 1 && /creators.*not the file that was written/.test(hurt.stdout), said(hurt));

console.log(`\n${passed} passed, ${failed} failed${built ? "" : " (the site was not built, so its pages were skipped)"}`);
process.exit(failed ? 1 : 0);
