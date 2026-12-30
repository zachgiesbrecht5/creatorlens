// How well does reading descriptions find paid videos, judged by YouTube's own "includes paid promotion" flag?
//
//   YT_API_KEY=… npx tsx scripts/bench-youtube.mts ids.txt
//
// ids.txt: one video id per line (keep samples out of this public repository). Reads videos.list only: 1 quota unit
// per 50 videos. Writes nothing. The flag is set by the creator, so it misses undisclosed deals and says nothing about
// which brand paid: it measures "is this paid", not "is the brand right".
import fs from "node:fs";
import { addLearnedAliases, buildSelfRefKeys, detectYouTube, detectYouTubeV2, getVideos, resetAliases, UNKNOWN_BRAND } from "../packages/engine/src/index";
import { loadVocabulary } from "../packages/engine/src/vocabulary";

const key = process.env.YT_API_KEY, file = process.argv[2];
if (!key || !file) { console.error("usage: YT_API_KEY=… npx tsx scripts/bench-youtube.mts ids.txt [learned.json]"); process.exit(1); }
loadVocabulary(); resetAliases();
if (process.argv[3]) addLearnedAliases(JSON.parse(fs.readFileSync(process.argv[3], "utf8")));
const ids = [...new Set(fs.readFileSync(file, "utf8").split(/\s+/).filter((x) => /^[\w-]{11}$/.test(x)))], meter = { units: 0 };
const videos = await getVideos(key, ids, meter, { paidFlag: true });

/** Wilson 95% interval: honest about small samples. */
const share = (n: number, d: number) => { if (!d) return "n/a"; const p = n / d, z = 1.96, m = (p + (z * z) / (2 * d)) / (1 + (z * z) / d), h = (z * Math.sqrt((p * (1 - p)) / d + (z * z) / (4 * d * d))) / (1 + (z * z) / d); return `${n}/${d} = ${Math.round(p * 100)}% (${Math.round((m - h) * 100)} to ${Math.round((m + h) * 100)})`; };
const rows = videos.map((v) => {
  const self = buildSelfRefKeys(v.channelTitle || "", ""), text = { title: v.title, description: v.description, tags: v.tags };
  return { flag: v.paidFlag, v1: detectYouTube(text, self).some((d) => d.confidenceLabel === "High"), v2: detectYouTubeV2(text, self).some((d) => d.confidenceLabel === "High"), named: detectYouTubeV2({ ...text, paidFlag: v.paidFlag }, self).some((d) => d.relationship === "confirmed_paid" && d.brand !== UNKNOWN_BRAND) };
});
const paid = rows.filter((r) => r.flag === true), not = rows.filter((r) => r.flag === false);
console.log(`${ids.length} ids, ${videos.length} still public, ${meter.units} quota units. Flag set on ${paid.length}, not set on ${not.length}, not reported on ${rows.length - paid.length - not.length}.\n`);
console.table([
  { measure: "paid videos found from the text", production: share(paid.filter((r) => r.v1).length, paid.length), new: share(paid.filter((r) => r.v2).length, paid.length) },
  { measure: "unflagged videos called High", production: share(not.filter((r) => r.v1).length, not.length), new: share(not.filter((r) => r.v2).length, not.length) },
  { measure: "paid videos with a named brand, flag on", production: "flag not read", new: share(paid.filter((r) => r.named).length, paid.length) },
]);
