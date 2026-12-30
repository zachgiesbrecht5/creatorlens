// Switches for the second-generation scanner. Unset means: behave exactly as before.
//
//   IG_DETECTOR / YT_DETECTOR   v1 (default) | shadow | v2
//       shadow keeps storing what v1 finds and writes the differences to detector_shadow, so v2 can be judged on
//       real scans before it is allowed to change a print.
//   SUPERSEDE_STALE=on          after a scan, retire stored rows for posts that were read again and no longer match.
//                               Reversible: rows get status 'rejected' with status_reason 'superseded:…'.
//   STORE_CAPTIONS=on           keep the Instagram captions a scan read, so detection can be re-run without fetching.
//   IG_DEEP_POSTS=1000          how many Instagram posts to read for roster creators and for prints a person asked for (250 when unset,
//                               2,000 at most). One request per 50 posts. The watch list and background scans stay at their usual length.
//   META_BRANDED_CONTENT_TOKEN  a token whose owner has confirmed their identity with Meta. Adds Instagram's own
//                               paid-partnership label as a source (v2 and shadow only).
import type { DetectorMode } from "@creatorlens/engine";

const mode = (v: string | undefined): DetectorMode => (v === "v2" || v === "shadow" ? v : "v1");
const posts = (v: string | undefined): number | undefined => { const n = Math.floor(Number(v)); return n >= 250 ? Math.min(2000, n) : undefined; };
const on = (v: string | undefined) => /^(?:1|on|true|yes)$/i.test(String(v || ""));

export const flags = (env: NodeJS.ProcessEnv = process.env) => ({
  ig: mode(env.IG_DETECTOR), yt: mode(env.YT_DETECTOR),
  supersede: on(env.SUPERSEDE_STALE), captions: on(env.STORE_CAPTIONS), deepPosts: posts(env.IG_DEEP_POSTS),
  labelToken: env.META_BRANDED_CONTENT_TOKEN && env.META_BRANDED_CONTENT_TOKEN !== "PASTE_ME" ? env.META_BRANDED_CONTENT_TOKEN : null,
});
export type Flags = ReturnType<typeof flags>;
