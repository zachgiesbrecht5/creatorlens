// Does our access to Meta's paid-partnership library work, and what does it return?
//
//   META_BRANDED_CONTENT_TOKEN=… npx tsx scripts/probe-labels.mts <instagram username> [YYYY-MM-DD]
//
// One or a few read-only calls. Works for a creator (who paid them) or a brand (whom it paid). Prints no token.
import { brandedContentSearch } from "../packages/engine/src/branded-content";

const token = process.env.META_BRANDED_CONTENT_TOKEN, who = process.argv[2];
if (!token || !who) { console.error("usage: META_BRANDED_CONTENT_TOKEN=… npx tsx scripts/probe-labels.mts <username> [from]"); process.exit(1); }
const r = await brandedContentSearch(token, who, { from: process.argv[3] });
console.log(`${r.posts.length} labelled posts in ${r.calls} call${r.calls === 1 ? "" : "s"}${r.complete ? "" : ", more exist"}`);
const by = new Map<string, number>();
for (const p of r.posts) for (const x of p.creator.handle === who.toLowerCase().replace(/^@/, "") ? p.partners : [p.creator]) by.set(x.handle || x.name, (by.get(x.handle || x.name) || 0) + 1);
console.table([...by].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([name, posts]) => ({ name, posts })));
