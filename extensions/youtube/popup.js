const $ = (id) => document.getElementById(id);
const send = (m) => chrome.runtime.sendMessage(m).catch((e) => ({ ok: false, error: String(e) }));
const say = (t, bad) => { $("msg").textContent = t || ""; $("msg").className = bad ? "bad" : "note"; };
let feed = null;
let scoutFeed = null;

async function refresh() {
  $("ver").textContent = "v" + chrome.runtime.getManifest().version;
  const s = await send({ type: "status", live: true });
  const on = !!s?.connected;
  $("conn").textContent = on ? `Connected${s.email ? " as " + s.email : ""}` : s?.error || "Not connected";
  $("conn").className = on ? "ok" : "bad";
  $("connectBox").style.display = on ? "none" : "block";
  $("connectedBox").style.display = on ? "flex" : "none";
  feed = on ? s.feed : null;
  $("sheetBox").style.display = feed ? "block" : "none";
  // Scout mode is for the Rootfor team: the server says who that is.
  const scout = on && !!s.scout;
  scoutFeed = scout ? s.scoutFeed || null : null;
  $("scoutBox").style.display = scout ? "block" : "none";
  $("copyScout").style.display = scoutFeed ? "block" : "none";
  if (scout) paintScout(scoutLive(await chrome.storage.local.get(["scoutOn", "scoutOnAt"])));
  paintNeeds(on ? (await send({ type: "needs" }))?.needs : null);
}
// Rootfor team: what needs you, straight from your deals. The server decides who sees this.
function paintNeeds(n) {
  $("needsBox").style.display = n ? "block" : "none";
  if (!n) return;
  const list = $("needsList"); list.textContent = "";
  if (!n.items.length) { const p = document.createElement("div"); p.className = "note"; p.textContent = "Nothing needs you right now."; list.appendChild(p); return; }
  for (const it of n.items) {
    const b = document.createElement("button"); b.className = "need"; b.dataset.sev = String(it.severity || 1); b.textContent = it.title;
    if (it.detail) { const s = document.createElement("small"); s.textContent = it.detail; b.appendChild(s); }
    b.addEventListener("click", () => send({ type: "openUrl", url: it.url }));
    list.appendChild(b);
  }
  if (n.more) { const p = document.createElement("div"); p.className = "note"; p.style.marginTop = "6px"; p.textContent = `and ${n.more} more`; list.appendChild(p); }
}
// Scout switches itself off two hours after it was switched on (the page script enforces the same rule).
const SCOUT_MAX_MS = 2 * 60 * 60 * 1000;
const scoutLive = (v) => !!v?.scoutOn && Date.now() - (Number(v?.scoutOnAt) || 0) < SCOUT_MAX_MS;
function paintScout(isOn) {
  $("scoutToggle").textContent = isOn ? "Scout is on · click to switch off" : "Scout is off · click to switch on";
  $("scoutToggle").className = isOn ? "gh on" : "gh";
}

$("openConnect").addEventListener("click", () => send({ type: "open" }));
$("openDeals").addEventListener("click", () => send({ type: "openUrl", url: "https://sponsorprint.com/crm" }));
$("saveKey").addEventListener("click", async () => {
  const r = await send({ type: "setKey", key: $("key").value });
  say(r?.ok ? "Connected." : r?.error || "Could not connect", !r?.ok);
  refresh();
});
$("disconnect").addEventListener("click", async () => { await send({ type: "disconnect" }); say("Disconnected."); refresh(); });
$("copyFormula").addEventListener("click", async () => {
  if (!feed) return;
  await navigator.clipboard.writeText(`=IMPORTDATA("${feed}")`);
  say("Formula copied. Paste it into cell A1 of an empty tab.");
});
$("scoutToggle").addEventListener("click", async () => {
  const next = !scoutLive(await chrome.storage.local.get(["scoutOn", "scoutOnAt"]));
  await chrome.storage.local.set({ scoutOn: next, scoutOnAt: next ? Date.now() : 0 });
  paintScout(next);
  say(next ? "Scout is on for the next 2 hours. Open Instagram and scroll." : "Scout is off.");
});
$("copyScout").addEventListener("click", async () => {
  if (!scoutFeed) return;
  await navigator.clipboard.writeText(`=IMPORTDATA("${scoutFeed}")`);
  say("Scout formula copied. Paste it into cell A1 of an empty tab.");
});
refresh();
