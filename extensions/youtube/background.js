// Sponsorprint for YouTube and Instagram: background service worker.
// Owns the Sponsorprint key and every network call, so the pages never see the key.
// The only host this talks to is sponsorprint.com. It never calls YouTube or Instagram.

const BASE = "https://sponsorprint.com/api/ext";
const SCOUT_RECHECK_MS = 12 * 60 * 60 * 1000;   // how often to re-read whether this account is on the team
const UPGRADE_RECHECK_MS = 2 * 60 * 1000;       // while the site has not been updated for Instagram yet, look again this often

const get = (keys) => chrome.storage.local.get(keys);
const set = (obj) => chrome.storage.local.set(obj);

async function call(method, { path = "print", query, body } = {}) {
  const { spKey } = await get("spKey");
  if (!spKey) return { ok: false, status: 401, error: "Not connected to Sponsorprint" };
  const url = query ? `${BASE}/${path}?${new URLSearchParams(query)}` : `${BASE}/${path}`;
  try {
    const r = await fetch(url, { method, headers: { authorization: `Bearer ${spKey}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { ...j, ok: r.ok && j.ok !== false, status: r.status, error: j.error || (r.ok ? null : `Sponsorprint returned ${r.status}`) };
  } catch (e) {
    return { ok: false, status: 0, error: "Can't reach sponsorprint.com" };
  }
}

async function ping() {
  const r = await call("GET");
  // ig: the site understands Instagram requests (false on a site deployed before this version).
  // scout: this account may use Scout mode on Instagram (Rootfor team only; the server decides).
  if (r.ok) await set({ spEmail: r.email || null, spFeed: r.feed_url || null, spIg: !!r.ig, spScout: !!r.scout, spScoutFeed: r.scout_feed_url || null, spScoutAt: Date.now() });
  return r;
}

// ── Needs you (Rootfor team): a count on the icon, the list in the popup ──
// Asks Sponsorprint every ten minutes what needs this person (a late payment, overdue content, a creator
// with an empty month, a deal waiting for a yes). Titles only; nothing about the page you are on is sent.
const NEEDS_ALARM = "sp-needs";
async function refreshNeeds() {
  const { spKey } = await get("spKey");
  if (!spKey) { await set({ spNeeds: null }); chrome.action.setBadgeText({ text: "" }); return null; }
  const r = await call("GET", { path: "needs" });
  if (r.ok && r.team) {
    await set({ spNeeds: { at: Date.now(), count: r.count || 0, items: r.items || [], more: r.more || 0 } });
    chrome.action.setBadgeBackgroundColor({ color: r.urgent ? "#c8362e" : "#2f5bff" });
    chrome.action.setBadgeText({ text: r.count ? String(Math.min(99, r.count)) : "" });
    return r;
  }
  // not on the team, or the key stopped working: clear it. A network blip or a server hiccup leaves the last count showing.
  if (r.ok || [401, 403, 404].includes(r.status)) { await set({ spNeeds: null }); chrome.action.setBadgeText({ text: "" }); }
  return r;
}
const armNeeds = () => chrome.alarms.create(NEEDS_ALARM, { periodInMinutes: 10, delayInMinutes: 0.5 });
chrome.runtime.onInstalled.addListener(armNeeds);
chrome.runtime.onStartup.addListener(armNeeds);
chrome.alarms.get(NEEDS_ALARM, (a) => { if (!a) armNeeds(); });   // every time the worker wakes: make sure the timer still exists
chrome.alarms.onAlarm.addListener((a) => { if (a.name === NEEDS_ALARM) refreshNeeds(); });

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    if (msg?.type === "needs") { await refreshNeeds(); const { spNeeds } = await get("spNeeds"); return { ok: true, needs: spNeeds || null }; }
    if (msg?.type === "openUrl") { const u = String(msg.url || ""); if (/^https:\/\/(www\.)?sponsorprint\.com\//.test(u)) await chrome.tabs.create({ url: u }); return { ok: true }; }
    if (msg?.type === "status") {
      const { spKey, spEmail, spFeed, spIg, spScout, spScoutFeed, spScoutAt } = await get(["spKey", "spEmail", "spFeed", "spIg", "spScout", "spScoutFeed", "spScoutAt"]);
      // Ask the server when the page wants a live check, or when what we know about it is missing or stale.
      const stale = spScout === undefined || Date.now() - (spScoutAt || 0) > (spIg ? SCOUT_RECHECK_MS : UPGRADE_RECHECK_MS);
      const live = spKey && (msg.live || stale) ? await ping() : null;
      const fresh = live?.ok ? live : null;
      return {
        connected: !!spKey && (msg.live && live ? live.ok : true), email: fresh?.email || spEmail || null, feed: fresh?.feed_url || spFeed || null,
        ig: fresh ? !!fresh.ig : !!spIg, scout: fresh ? !!fresh.scout : !!spScout, scoutFeed: fresh ? fresh.scout_feed_url || null : spScoutFeed || null,
        error: msg.live && live && !live.ok ? live.error : null, version: chrome.runtime.getManifest().version,
      };
    }
    if (msg?.type === "setKey") {
      const key = String(msg.key || "").trim();
      if (!/^sp_[A-Za-z0-9_-]{16,}$/.test(key)) return { ok: false, error: "That doesn't look like a Sponsorprint key (starts with sp_)" };
      const { spKey: old } = await get("spKey");
      await set({ spKey: key });
      const r = await ping();
      if (!r.ok) { if (old) await set({ spKey: old }); else await chrome.storage.local.remove("spKey"); return { ok: false, error: r.error }; }
      refreshNeeds();
      return { ok: true, email: r.email };
    }
    if (msg?.type === "disconnect") { await chrome.storage.local.remove(["spKey", "spEmail", "spFeed", "spIg", "spScout", "spScoutFeed", "spScoutAt", "spNeeds"]); chrome.action.setBadgeText({ text: "" }); return { ok: true }; }
    const ig = msg?.platform === "instagram" ? { platform: "instagram" } : {};
    // Badge + results for one creator. Reads Sponsorprint's database only: no YouTube or Instagram quota.
    if (msg?.type === "check") return call("GET", { query: { ...ig, handle: String(msg.handle || ""), ...(msg.job ? { job: String(msg.job) } : {}) } });
    // The click: pull (or re-pull) the print.
    if (msg?.type === "pull") return call("POST", { body: { ...ig, handle: String(msg.handle || ""), force: msg.force === true } });
    // Scout mode: emails in the bios of the Instagram usernames on screen. Team only; the server checks.
    if (msg?.type === "bio") return call("POST", { path: "bio", body: { handles: (Array.isArray(msg.handles) ? msg.handles : []).slice(0, 30).map(String) } });
    if (msg?.type === "open") { await chrome.tabs.create({ url: "https://sponsorprint.com/extension" }); return { ok: true }; }
    return { ok: false, error: "unknown message" };
  })().then(reply, (e) => reply({ ok: false, error: String(e?.message || e) }));
  return true;
});
