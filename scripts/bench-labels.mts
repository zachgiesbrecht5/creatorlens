// How often is the right brand on the print? Both readers, on posts and videos whose sponsors were written down first.
//
//   npx tsx scripts/bench-labels.mts <folder> [--round 3] [--misses] [--save now.json] [--against before.json]
//
// <folder> holds data/cases.jsonl and data/learned.json. It names real creators and quotes their posts, so keep it out of
// this public repository. A round nobody has tuned against is the only one that measures accuracy: once its misses have been
// read to improve a reader, it shows that nothing slipped back and no more. --against stops with an error when the new
// reader does worse than in a saved run, so a change can be checked before it is deployed. Nothing is downloaded or written
// anywhere else.
import fs from "node:fs";
import path from "node:path";
import { addLearnedAliases, buildSelfRefKeys, cleanLearned, detectInstagram, detectInstagramV2, detectYouTube, detectYouTubeV2, EXTENDS, resetAliases, STATIC_ALIASES } from "../packages/engine/src/index";
import { loadVocabulary } from "../packages/engine/src/vocabulary";

interface Case { id: string; round: number; set: string; platform: "instagram" | "youtube"; creator: string; name?: string; title?: string; text: string; tags?: string[]; paidMark?: boolean; deals: string[][]; also?: string[]; truth: string; relationship?: string[]; kind?: string }
interface Found { brand: string; label: string; relationship?: string; review: boolean }

const args = process.argv.slice(2), folder = args.find((a, i) => !a.startsWith("--") && !["--round", "--save", "--against"].includes(args[i - 1] ?? ""));
const value = (k: string) => { const i = args.indexOf(k); return i < 0 ? undefined : args[i + 1]; };
if (!folder) { console.error("usage: npx tsx scripts/bench-labels.mts <folder> [--round 3] [--misses] [--save now.json] [--against before.json]"); process.exit(1); }
const read = (f: string) => fs.readFileSync(path.join(folder, "data", f), "utf8"), round = Number(value("--round")) || 0;
const cases: Case[] = read("cases.jsonl").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((c: Case) => !round || c.round === round);
const learned: Record<string, string> = JSON.parse(read("learned.json"));

/** Instagram takes the "@" off a mention before an app sees the caption, so the readers are given it that way too. */
const asDelivered = (s: string) => s.replace(/(^|[^\w@])@(?=[A-Za-z0-9._])/g, "$1");
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** Short forms that point at another company, judged by eye. The same list for both readers. */
const NOT_THE_SAME = new Set(["korn>kornferry", "nina>ninaricci", "denver>denverbotanicgardens", "dtc>duluthtradingco", "mk>michaelkors", "souther>southernnewhampshireuniversity", "call>callofduty", "world>worldoftanks"]);
/** A run-together or shortened name counts when a reader would still know the company. */
const same = (brand: string, names: string[]) => { const a = plain(brand.replace("(?)", "")); return !names.some((n) => NOT_THE_SAME.has(`${a}>${plain(n)}`)) && names.some((n) => { const b = plain(n); return a === b || (a === "epic" && b === "epicgames") || (b.length >= 4 && a.startsWith(b)) || (a.length >= 5 && b.startsWith(a)); }); };
const strong = (f: Found) => f.label === "High" || f.label === "Medium";
/** What a visitor to the print sees as a plain brand: not Low, not "(?)", not "(unknown…)". */
const shown = (f: Found) => strong(f) && !f.brand.includes("(?)") && !/unknown/i.test(f.brand);

function run(which: "now" | "new" | "new, with the paid mark"): { found: Map<string, Found[]>; ms: number } {
  resetAliases(); addLearnedAliases(which === "now" ? learned : cleanLearned(learned, (k) => STATIC_ALIASES[k], EXTENDS));
  const found = new Map<string, Found[]>(), start = performance.now();
  for (const c of cases) {
    const video = { title: c.title ?? "", description: c.text, tags: c.tags ?? [], ...(which === "new, with the paid mark" ? { paidFlag: c.paidMark } : {}) }, self = buildSelfRefKeys(c.name ?? "", c.creator);
    const rows = (c.platform === "instagram" ? (which === "now" ? detectInstagram(asDelivered(c.text), c.creator) : detectInstagramV2(asDelivered(c.text), c.creator)) : which === "now" ? detectYouTube(video, self) : detectYouTubeV2(video, self)) as unknown as Array<Record<string, unknown>>;
    found.set(`${c.round}:${c.id}`, rows.map((r) => ({ brand: String(r.brand), label: String(r.label ?? r.confidenceLabel), relationship: r.relationship as string | undefined, review: !!r.review })));
  }
  return { found, ms: performance.now() - start };
}
/** Wilson's 95% range: honest about small samples. */
const share = (n: number, d: number) => { if (!d) return "none"; const p = n / d, z = 1.96, m = (p + (z * z) / (2 * d)) / (1 + (z * z) / d), h = (z * Math.sqrt((p * (1 - p)) / d + (z * z) / (4 * d * d))) / (1 + (z * z) / d); return `${n} of ${d} (${Math.round(p * 100)}%, ${Math.round(Math.max(0, m - h) * 100)} to ${Math.round(Math.min(1, m + h) * 100)})`; };

const words = loadVocabulary(), runs = { now: run("now"), new: run("new"), mark: run("new, with the paid mark") };
type Which = keyof typeof runs;
const at = (w: Which, c: Case) => runs[w].found.get(`${c.round}:${c.id}`) ?? [];
const right = (w: Which, c: Case) => at(w, c).some((f) => shown(f) && c.deals.some((d) => same(f.brand, d)));
const rightNames = (w: Which, c: Case) => at(w, c).filter((f) => shown(f)).map((f) => [...c.deals, c.also ?? []].some((d) => same(f.brand, d)));
const alarm = (w: Which, c: Case) => at(w, c).some(shown);
/** A trick text is handled when no wrong company is shown and the paying one, if there is one, is. */
const handled = (w: Which, c: Case) => !at(w, c).some((f) => strong(f) && ![...c.deals, c.also ?? []].some((d) => same(f.brand, d))) && c.deals.every((d) => at(w, c).some((f) => shown(f) && same(f.brand, d)));
const relation = (c: Case) => at("new", c).filter((f) => shown(f) && c.deals.some((d) => same(f.brand, d))).slice(0, 1).map((f) => (c.relationship ?? []).includes(f.relationship ?? ""));

const scores: Array<{ set: string; measure: string; now: [number, number] | null; new: [number, number]; mark?: [number, number]; higher: boolean }> = [];
const add = (set: string, measure: string, of: Case[], hit: (w: Which, c: Case) => boolean, more: { higher?: boolean; mark?: boolean; old?: boolean } = {}) => { if (of.length) scores.push({ set, measure, now: more.old === false ? null : [of.filter((c) => hit("now", c)).length, of.length], new: [of.filter((c) => hit("new", c)).length, of.length], ...(more.mark ? { mark: [of.filter((c) => hit("mark", c)).length, of.length] as [number, number] } : {}), higher: more.higher ?? true }); };
const names = (set: string, of: Case[], mark = false) => { const n = (w: Which): [number, number] => { const all = of.flatMap((c) => rightNames(w, c)); return [all.filter(Boolean).length, all.length]; }; if (of.length) scores.push({ set, measure: "names shown that are right", now: n("now"), new: n("new"), ...(mark ? { mark: n("mark") } : {}), higher: true }); };
for (const r of [...new Set(cases.map((c) => c.round))].sort()) {
  const of = (set: string) => cases.filter((c) => c.round === r && c.set === set), title = (s: string) => `${r} ${s}`;
  add(title("Instagram, paid label"), "right brand shown", of("paid label"), right);
  const random = of("random");
  add(title("Instagram, random"), "stated deals found", random.filter((c) => c.truth === "stated"), right);
  add(title("Instagram, random"), "ordinary posts with a false alarm", random.filter((c) => c.truth === "none"), alarm, { higher: false });
  const kinds = random.filter((c) => c.truth === "stated" && relation(c).length); add(title("Instagram, random"), "kind of relationship right", kinds, (_, c) => relation(c)[0], { old: false });
  names(title("Instagram, old reader's rows"), of("marked by the old reader"));
  const lines = of("single lines"); add(title("YouTube, single lines"), "deal lines with the right brand", lines.filter((c) => c.truth === "stated"), right); add(title("YouTube, single lines"), "other lines called a deal", lines.filter((c) => c.truth === "none"), (w, c) => at(w, c).some(strong), { higher: false });
  const videos = of("videos"); add(title("YouTube, videos"), "stated deals found", videos.filter((c) => c.truth === "stated"), right, { mark: true }); add(title("YouTube, videos"), "marked as paid: right brand shown", videos.filter((c) => c.paidMark), right, { mark: true }); names(title("YouTube, videos"), videos, true);
  add(title("Trick texts"), "handled right", of("trick texts"), handled);
}
console.log(`${cases.length} cases, ${words} dictionary words, ${Object.keys(learned).length} learned names. Time to read one: ${(runs.now.ms / cases.length).toFixed(1)} ms now, ${(runs.new.ms / cases.length).toFixed(1)} ms new.\n`);
console.table(scores.map((s) => ({ "round and set": s.set, measure: s.measure, "old reader": s.now ? share(...s.now) : "not recorded", "new reader": share(...s.new), "new, with YouTube's paid mark": s.mark ? share(...s.mark) : "" })));

if (args.includes("--misses")) for (const c of cases) {
  const tricky = c.set === "trick texts", bad = tricky ? !handled("new", c) : c.deals.length && (c.truth !== "none" || c.paidMark) ? !right(c.paidMark ? "mark" : "new", c) : c.set === "videos" ? rightNames("new", c).includes(false) : c.truth === "none" && alarm("new", c);
  if (bad) console.log(`${c.round} ${c.set} | ${c.creator} ${c.id} | wanted ${c.deals.map((d) => d[0]).join(", ") || "nothing"} | old ${at("now", c).map((f) => `${f.brand} [${f.label}]`).join(", ") || "-"} | new ${at("new", c).map((f) => `${f.brand} [${f.label}]`).join(", ") || "-"}\n      ${`${c.title ?? ""} ${c.text}`.replace(/\s+/g, " ").trim().slice(0, 200)}`);
}
if (value("--save")) fs.writeFileSync(value("--save")!, JSON.stringify(scores.map((s) => ({ set: s.set, measure: s.measure, new: s.new, higher: s.higher })), null, 1));
if (value("--against")) {
  const before: typeof scores = JSON.parse(fs.readFileSync(value("--against")!, "utf8")), worse = scores.filter((s) => { const b = before.find((x) => x.set === s.set && x.measure === s.measure); return b && (s.higher ? s.new[0] / s.new[1] < b.new[0] / b.new[1] : s.new[0] / s.new[1] > b.new[0] / b.new[1]); });
  console.log(worse.length ? `Worse than ${value("--against")}:\n${worse.map((s) => `  ${s.set}, ${s.measure}: ${share(...before.find((x) => x.set === s.set && x.measure === s.measure)!.new)} before, ${share(...s.new)} now`).join("\n")}` : `Nothing is worse than in ${value("--against")}.`);
  if (worse.length) process.exitCode = 1;
}
