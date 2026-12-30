// Loaded before the worker (node --import): the outside world, answered from world.mjs. Only localhost gets through.
//   LABELS=on|down   Meta's label library answers, or refuses the token
//   SLOW_SITES=on    a website that is not in world.mjs keeps the line open instead of not existing
import { appendFileSync } from "node:fs";
import { instagram, youtube, labels, sites } from "./world.mjs";
const real = globalThis.fetch, DAY = 864e5, now = Date.now();
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const ago = (days) => new Date(now - days * DAY).toISOString();
const note = (line) => { if (process.env.CALLS) appendFileSync(process.env.CALLS, line + "\n"); };

globalThis.fetch = async (input, init) => {
  const u = new URL(String(input?.url || input));
  if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return real(input, init);
  note(`${u.hostname}${u.pathname}`);
  if (u.hostname === "graph.facebook.com") {
    if (u.pathname.endsWith("/branded_content_search")) {
      if (process.env.LABELS !== "on") return json({ error: { code: 190, message: "Error validating access token" } }, 400);
      return json({ data: (labels[u.searchParams.get("ig_username")] || []).map((l) => ({ creation_date: l.at, type: "IG_REEL", url: `https://www.instagram.com/reel/${l.code}/`, creator: { id: "1", name: u.searchParams.get("ig_username") }, partners: [{ id: "2", name: l.name, url: `https://www.instagram.com/${l.partner}/` }] })) });
    }
    const q = decodeURIComponent(u.search), who = q.match(/business_discovery\.username\(([^)]+)\)/)?.[1], c = instagram[who];
    if (!c) return json({ error: { code: 110, error_subcode: 2207013, message: `Cannot find User with username: ${who}` } }, 400);
    const size = Number(q.match(/media\.limit\((\d+)\)/)?.[1] || 0), from = Number(q.match(/\.after\((\d+)\)/)?.[1] || 0), page = c.posts.slice(from, from + size), to = from + page.length;
    return json({ business_discovery: {
      ...(from ? {} : { id: c.id, username: who, name: c.name, followers_count: c.followers, media_count: c.posts.length, biography: c.bio }),
      ...(page.length ? { media: { data: page.map((p, i) => ({ id: `${c.id}_${from + i}`, caption: p.text, permalink: `https://www.instagram.com/p/${p.code || `X${c.id}n${from + i}`}/`, timestamp: ago((from + i) * 2 + 1), like_count: 40, comments_count: 3, media_type: "IMAGE" })), paging: to < c.posts.length ? { cursors: { after: String(to) } } : {} } } : {}),
    } });
  }
  if (u.hostname === "www.googleapis.com" && u.pathname.startsWith("/youtube/")) {
    const p = u.searchParams, all = Object.entries(youtube);
    if (u.pathname.endsWith("/channels")) { const hit = all.find(([h, c]) => h === String(p.get("forHandle") || "").toLowerCase() || c.id === p.get("id")); return json({ items: hit ? [{ id: hit[1].id, snippet: { title: hit[1].name, customUrl: `@${hit[0]}`, description: hit[1].bio }, statistics: { subscriberCount: String(hit[1].subscribers) }, contentDetails: { relatedPlaylists: { uploads: `UU${hit[1].id}` } } }] : [] }); }
    if (u.pathname.endsWith("/playlistItems")) { const c = all.find(([, x]) => `UU${x.id}` === p.get("playlistId"))?.[1], from = Number(p.get("pageToken") || 0), s = (c?.videos || []).slice(from, from + 50); return json({ items: s.map((_, i) => ({ contentDetails: { videoId: `${c.id}_${from + i}`, videoPublishedAt: ago((from + i) * 5 + 1) } })), ...(from + 50 < (c?.videos.length || 0) ? { nextPageToken: String(from + 50) } : {}) }); }
    if (u.pathname.endsWith("/videos")) return json({ items: String(p.get("id") || "").split(",").map((id) => { const c = all.find(([, x]) => id.startsWith(`${x.id}_`))?.[1], n = Number(id.split("_").pop()), v = c?.videos[n]; return v && { id, snippet: { title: v.title, description: v.text, publishedAt: ago(n * 5 + 1), tags: [], channelId: c.id, channelTitle: c.name }, statistics: { viewCount: "1200" }, contentDetails: { duration: "PT9M" }, ...(String(p.get("part")).includes("paidProductPlacementDetails") ? { paidProductPlacementDetails: { hasPaidProductPlacement: v.paid } } : {}) }; }).filter(Boolean) });
    return json({ items: [] });
  }
  if (u.hostname === "api.anthropic.com") return json({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }, 400);
  if (u.hostname.endsWith(".googleapis.com")) return json({ error: { message: "not part of the local copy" } }, 403);
  const title = sites[u.hostname.replace(/^www\./, "")];
  if (!title && process.env.SLOW_SITES === "on") return new Promise((_, no) => init?.signal?.addEventListener("abort", () => no(new Error("aborted"))));      // answers nobody until the caller gives up
  if (!title) throw new Error(`getaddrinfo ENOTFOUND ${u.hostname}`);
  const r = new Response(`<title>${title}</title>`, { headers: { "content-type": "text/html" } });
  Object.defineProperty(r, "url", { value: `https://${u.hostname}/` }); return r;
};
