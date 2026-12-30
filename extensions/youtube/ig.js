// Sponsorprint on Instagram: content script.
//
// 1. Print button. On a profile page the same button as on YouTube: it asks Sponsorprint
//    "is there a print for this creator?" (a database lookup) and a scan starts only on click.
//    The only thing read from Instagram is the handle in the address bar.
//
// 2. Scout mode (Rootfor team only, off until switched on). While it is on, the usernames
//    written on the screen are sent to Sponsorprint, which answers with any email typed into
//    each creator's bio. The bio comes from Instagram's official business lookup on the server,
//    never from this page. A small marker sits beside each name with an email, and the Scout
//    card lists them with a copy button.
//    What Scout does not do: read posts, captions, counts or "Paid partnership" labels, look
//    inside Instagram's page data, or make any request to Instagram.
//
// All of the UI lives in shadow DOM on top of the page. Nothing is added to Instagram's markup.
(() => {
  if (window.__sponsorprintIg) return;
  window.__sponsorprintIg = true;
  const core = globalThis.__spIgCore;
  if (!core) return;

  const POLL_MS = 4000;
  const POLL_MAX_MS = 4 * 60 * 1000;
  const CACHE_MS = 5 * 60 * 1000;
  const SCAN_MS = 500;                    // how often the names on screen are re-read while Scout is on
  const DWELL_MS = 700;                   // a name has to stay on screen this long before it is checked
  const BATCH = 12;                       // names per request
  const GAP_MS = 1200;                    // pause between requests
  const RETRIES = 5;                      // per name, when the server says "ask again"
  const LIMIT_PAUSE_MS = 5 * 60 * 1000;   // wait this long after the hourly limit is reached
  const SCOUT_MAX_MS = 2 * 60 * 60 * 1000;   // Scout switches itself off after this long, so it is never left running by accident
  const CARD_ROWS = 6;

  let dead = false;   // the extension was reloaded under this page: stop quietly until the tab is refreshed
  const fail = (e) => ({ ok: false, status: 0, error: String(e?.message || e) });
  const send = (m) => {
    if (dead) return Promise.resolve(fail("Reload this tab to reconnect Sponsorprint"));
    try { return chrome.runtime.sendMessage(m).catch(fail); }
    catch (e) { dead = true; shutdown(); return Promise.resolve(fail(e)); }
  };

  // ---------------------------------------------------------------- state
  let connected = false;
  let scoutAllowed = false;   // this Sponsorprint account is on the team
  let scoutOn = false;        // the switch
  let scoutSince = 0;         // when it was switched on
  const liveOn = (v) => !!v?.scoutOn && Date.now() - (Number(v?.scoutOnAt) || 0) < SCOUT_MAX_MS;
  // print button
  let current = null;         // { ref } profile in the address bar
  let state = { kind: "hidden" };   // hidden | disconnected | loading | none | ready | printing | error
  let data = null;
  let open = false;
  let pollTimer = null;
  let token = 0;
  const cache = new Map();    // handle -> { at, data }
  // scout
  const known = new Map();    // handle -> row from /api/ext/bio (ok | none)
  const tries = new Map();    // handle -> times asked
  const firstSeen = new Map();   // handle -> when it came on screen (this stretch)
  let visible = [];           // [{ handle, anchor }] names on screen now, in page order
  let inFlight = false;
  let lastSent = 0;
  let pausedUntil = 0;
  let budget = null;          // { left, per_hour, limited }
  let scoutNote = null;       // one line under the card when something needs saying
  let cardOpen = true;        // the list under the card's header; the header alone stays when folded
  let scanTimer = null;
  let frame = 0;

  // ---------------------------------------------------------------- ui shell
  const css = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
    .wrap{display:flex;flex-direction:column;align-items:flex-end;gap:10px}
    .bar{display:flex;align-items:center;gap:8px}
    .pill{display:inline-flex;align-items:center;gap:8px;border:0;cursor:pointer;border-radius:999px;padding:10px 16px 10px 12px;background:#0b0d12;color:#fff;font-size:13px;font-weight:600;letter-spacing:-.01em;box-shadow:0 6px 22px rgba(11,13,18,.28);transition:transform .12s ease,background .12s ease}
    .pill:hover{transform:translateY(-1px);background:#161a22}
    .pill:disabled{cursor:default;opacity:.92;transform:none}
    .pill.small{padding:8px 13px 8px 10px;font-size:12px}
    .dot{width:8px;height:8px;border-radius:50%;background:#5b6472;flex:0 0 auto}
    .dot.ok{background:#2fd08a}.dot.old{background:#f0b23c}.dot.go{background:#2f5bff;animation:pulse 1s ease-in-out infinite}.dot.bad{background:#ef5a50}
    @keyframes pulse{0%,100%{opacity:1}50%{opacity:.3}}
    .sub{font-weight:500;color:#aab2bf}
    .panel,.card{width:380px;max-width:calc(100vw - 40px);display:flex;flex-direction:column;background:#fff;color:#0b0d12;border:1px solid #e4e6ea;border-radius:14px;box-shadow:0 18px 50px rgba(11,13,18,.28);overflow:hidden}
    .panel{max-height:min(560px,calc(100vh - 170px))}
    .card{width:340px}
    .head{padding:14px 16px 12px;border-bottom:1px dashed #cfd3d9}
    .eyebrow{font:10px/1 "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:#5b6472;display:flex;justify-content:space-between;align-items:center;gap:10px}
    .x{border:0;background:none;cursor:pointer;color:#5b6472;font-size:16px;line-height:1;padding:2px 4px}
    .name{font-size:16px;font-weight:650;letter-spacing:-.02em;margin-top:8px}
    .meta{font-size:12px;color:#5b6472;margin-top:2px}
    .actions{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
    .btn{font:500 11.5px "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;padding:6px 10px;border:1px solid #cfd3d9;border-radius:999px;background:#fff;color:#0b0d12;cursor:pointer;text-decoration:none}
    .btn:hover{border-color:#0b0d12}
    .btn.primary{background:#2f5bff;border-color:#2f5bff;color:#fff}
    .btn.tiny{padding:3px 8px;font-size:10.5px}
    .list{overflow:auto;padding:4px 0}
    .row{padding:10px 16px;border-bottom:1px solid #f1f2f4}
    .row:last-child{border-bottom:0}
    .line{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
    .brand{font-size:13.5px;font-weight:600;color:#0b0d12;text-decoration:none}
    a.brand:hover{color:#2f5bff}
    .when{font:11px "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;color:#5b6472;white-space:nowrap}
    .tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:5px;align-items:center}
    .tag{font:10px "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;text-transform:uppercase;letter-spacing:.06em;padding:2px 6px;border-radius:4px;background:#f1f2f4;color:#5b6472}
    .tag.hi{background:#e7f7ef;color:#12854f}.tag.rep{background:#e9eeff;color:#2f5bff}.tag.warn{background:#fdf1dc;color:#9a5b00}
    .ev{font-size:11.5px;color:#2f5bff;text-decoration:none;margin-left:auto;white-space:nowrap}
    .note{padding:10px 16px 0;color:#5b6472;font-size:11.5px;line-height:1.45}
    .empty{padding:26px 16px;text-align:center;color:#5b6472;font-size:13px;line-height:1.5}
    .foot{padding:9px 16px;border-top:1px solid #f1f2f4;font-size:11px;color:#5b6472}
    .chead{display:block;width:100%;text-align:left;background:#fff;border:0;border-bottom:1px dashed #cfd3d9;padding:11px 14px 9px;cursor:pointer}
    .chead:hover{background:#f7f8fa}
    .chead.min{border-bottom:0;padding-bottom:11px}
    .chead .eyebrow span{white-space:nowrap}
    .cbody{overflow:auto;max-height:min(360px,calc(100vh - 260px))}
    .who{padding:9px 14px;border-bottom:1px solid #f1f2f4}
    .who:last-of-type{border-bottom:0}
    .who .line{align-items:center}
    .handle{font-size:13px;font-weight:600;color:#0b0d12;text-decoration:none}
    a.handle:hover{color:#2f5bff}
    .count{font:11px "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;color:#5b6472;white-space:nowrap}
    .mail{display:flex;align-items:center;gap:7px;margin-top:5px}
    .addr{font:12px "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace;color:#0b0d12;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;flex:1 1 auto;user-select:all}
    .quiet{font-size:12px;color:#8b93a1;margin-top:3px}
    .stat{display:flex;align-items:baseline;gap:8px;font-size:11.5px;line-height:1.45;color:#0b0d12;margin-top:4px;font-variant-numeric:tabular-nums}
    .stat .sl{flex:0 0 auto;min-width:86px;color:#8b93a1;text-transform:uppercase;font-size:10px;letter-spacing:.06em;white-space:nowrap}
    .stat .sv{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
    .stat b{font-weight:600}
    .stat .sr{color:#5b6472}
    .mk{width:8px;height:8px;border-radius:50%;flex:0 0 auto;background:#8b93a1}
    .mk.good{background:#12a060}.mk.own{background:#2f5bff}.mk.warn{background:#e09a1a}
    .cfoot{padding:8px 14px;border-top:1px solid #f1f2f4;font-size:11px;color:#5b6472;line-height:1.45}
  `;
  const markCss = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
    .m{position:fixed;left:0;top:0;z-index:1;width:16px;height:16px;border-radius:50%;border:1.5px solid #fff;padding:0;cursor:pointer;pointer-events:auto;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(11,13,18,.35);background:#12a060;will-change:transform}
    .m.own{background:#2f5bff}.m.warn{background:#e09a1a}
    .m svg{width:9px;height:9px;display:block}
    .m:hover{filter:brightness(1.08)}
    .tip{position:fixed;left:0;top:0;z-index:2;max-width:300px;padding:8px 10px;border-radius:10px;background:#0b0d12;color:#fff;font-size:12px;line-height:1.45;box-shadow:0 10px 30px rgba(11,13,18,.35);pointer-events:none;display:none;will-change:transform}
    .tip b{font-weight:600}.tip .a{font:11.5px "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,monospace}.tip .q{color:#aab2bf}
  `;
  function adopt(root, text) {
    try { const sheet = new CSSStyleSheet(); sheet.replaceSync(text); root.adoptedStyleSheets = [sheet]; }
    catch { const s = document.createElement("style"); s.textContent = text; root.append(s); }
  }
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function link(cls, text, href) { const a = el("a", cls, text); a.href = href; a.target = "_blank"; a.rel = "noopener noreferrer"; return a; }
  const safeUrl = (u) => { try { const x = new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`); return x.protocol === "https:" || x.protocol === "http:" ? x.href : null; } catch { return null; } };
  const fmtNum = core.fmtNum;
  const fmtDay = (iso) => { if (!iso) return ""; const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", year: "numeric" }); };
  const ago = (iso) => { const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000); if (!isFinite(days)) return ""; if (days < 1) return "today"; if (days < 31) return `${days}d ago`; if (days < 365) return `${Math.floor(days / 30)}mo ago`; return `${Math.floor(days / 365)}y ago`; };
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch { /* fall through */ }
    try { const ta = document.createElement("textarea"); ta.value = t; ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0"; document.body.append(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove(); return ok; } catch { return false; }
  }

  // The box: above Instagram's own Messages button, which sits in the bottom-right corner.
  const host = document.createElement("div");
  host.id = "sponsorprint-ig";
  host.style.cssText = "position:fixed;right:20px;bottom:84px;z-index:2147483000;display:none";
  const root = host.attachShadow({ mode: "closed" });
  adopt(root, css);
  const wrap = el("div", "wrap");
  const panel = el("div", "panel"); panel.style.display = "none";
  const card = el("div", "card"); card.style.display = "none";
  const bar = el("div", "bar");
  const scoutBtn = el("button", "pill small"); scoutBtn.type = "button"; scoutBtn.style.display = "none";
  const pill = el("button", "pill"); pill.type = "button"; pill.style.display = "none";
  bar.append(scoutBtn, pill);
  wrap.append(panel, card, bar);
  root.append(wrap);
  pill.addEventListener("click", onPill);
  scoutBtn.addEventListener("click", () => setScout(!scoutOn));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) { open = false; render(); } });

  // Markers float over the page beside each name. The layer never takes clicks itself.
  const layer = document.createElement("div");
  layer.id = "sponsorprint-ig-marks";
  layer.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:2147482990;pointer-events:none;display:none";
  const lroot = layer.attachShadow({ mode: "closed" });
  adopt(lroot, markCss);
  const tip = el("div", "tip");
  lroot.append(tip);
  const marks = new Map();    // anchor element -> { node, handle, x, y }
  const SVG = "http://www.w3.org/2000/svg";
  function envelope() {
    const svg = document.createElementNS(SVG, "svg"); svg.setAttribute("viewBox", "0 0 20 20"); svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG, "path"); path.setAttribute("fill", "#fff");
    path.setAttribute("d", "M2.5 4.5h15a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Zm.9 1.6v.3L10 10.9l6.6-4.5v-.3H3.4Zm13.2 2.1L10 12.7 3.4 8.2v5.7h13.2V8.2Z");
    svg.append(path); return svg;
  }

  function shutdown() {
    if (scanTimer) clearInterval(scanTimer); scanTimer = null;
    if (pollTimer) clearTimeout(pollTimer); pollTimer = null;
    cancelAnimationFrame(frame);
    host.remove(); layer.remove();
  }

  // ---------------------------------------------------------------- render: print button + panel
  function render() {
    if (dead) return;
    const showPill = state.kind !== "hidden";
    const showScout = connected && scoutAllowed;
    if ((!showPill && !showScout) || !document.body) { host.style.display = "none"; return; }
    if (!host.isConnected) document.body.appendChild(host);
    host.style.display = "block";

    // scout switch
    scoutBtn.style.display = showScout ? "inline-flex" : "none";
    if (showScout) {
      scoutBtn.replaceChildren(el("span", scoutOn ? "dot ok" : "dot"), el("span", null, scoutOn ? "Scout on" : "Scout off"));
      scoutBtn.title = scoutOn ? "Scout is checking the names on your screen for an email in their bio. Click to switch off. It switches itself off after 2 hours." : "Switch on to see which creators on your screen have an email in their bio.";
    }

    // print pill
    pill.style.display = showPill ? "inline-flex" : "none";
    if (showPill) {
      pill.replaceChildren();
      const dot = el("span", "dot");
      let label = "Pull the print"; let sub = null; pill.disabled = false;
      if (state.kind === "disconnected") { label = "Connect Sponsorprint"; dot.className = "dot bad"; }
      else if (state.kind === "loading") { label = "Sponsorprint"; sub = "checking"; }
      else if (state.kind === "printing") { label = "Printing"; sub = state.note || "reading their posts"; dot.className = "dot go"; }
      else if (state.kind === "error") { label = "Sponsorprint"; sub = "try again"; dot.className = "dot bad"; }
      else if (state.kind === "ready" && data) {
        const n = data.brand_count || 0;
        label = "Print ready"; sub = `${n} brand${n === 1 ? "" : "s"}${data.fresh ? "" : ` · ${ago(data.creator?.last_scanned_at)}`}`;
        dot.className = data.fresh ? "dot ok" : "dot old";
      }
      pill.append(dot, el("span", null, label));
      if (sub) pill.append(el("span", "sub", sub));
      pill.title = state.kind === "ready" ? "Sponsorprint already has this creator. Click to see the brands." : state.kind === "none" ? "Scan this profile for brand partnerships" : "";
    }

    renderPanel(showPill);
    renderCard();
  }

  function renderPanel(showPill) {
    panel.style.display = open && showPill ? "flex" : "none";
    if (!open || !showPill) return;
    panel.replaceChildren();
    const head = el("div", "head");
    const eyebrow = el("div", "eyebrow"); eyebrow.append(el("span", null, "Sponsorprint"));
    const x = el("button", "x", "×"); x.type = "button"; x.title = "Close"; x.addEventListener("click", () => { open = false; render(); });
    eyebrow.append(x); head.append(eyebrow);
    const c = data?.creator;
    head.append(el("div", "name", c?.name || `@${current?.ref || ""}`));
    panel.append(head);

    if (state.kind === "printing") {
      panel.append(el("div", "empty", "Printing. Sponsorprint is reading their recent posts for sponsors. This usually takes under a minute, and you can keep browsing."));
      return;
    }
    if (state.kind === "error") {
      panel.append(el("div", "empty", state.message || "Something went wrong. Try again in a minute."));
      const a = el("div", "actions"); a.style.padding = "0 16px 14px"; a.style.justifyContent = "center";
      const retry = el("button", "btn primary", "Try again"); retry.type = "button"; retry.addEventListener("click", () => pull(false)); a.append(retry); panel.append(a);
      return;
    }
    if (!data?.printed) { panel.append(el("div", "empty", "No print yet. Click the button to pull one.")); return; }

    const bits = [];
    if (c?.followers) bits.push(`${fmtNum(c.followers)} followers`);
    if (c?.category && c.category !== "Other") bits.push(c.category);
    if (c?.last_scanned_at) bits.push(`printed ${ago(c.last_scanned_at)}`);
    head.append(el("div", "meta", bits.join(" · ")));
    const actions = el("div", "actions");
    const full = data.print_url ? safeUrl(data.print_url) : null;
    if (full) actions.append(link("btn primary", "Open full print ↗", full));
    const copy = el("button", "btn", "Copy for Sheets"); copy.type = "button";
    copy.addEventListener("click", async () => { copy.textContent = (await copyText(tsv())) ? "Copied" : "Copy blocked"; setTimeout(() => { copy.textContent = "Copy for Sheets"; }, 1600); });
    if (data.brands?.length) actions.append(copy);
    const re = el("button", "btn", "↻ Re-print"); re.type = "button"; re.title = "Scan again for new deals"; re.addEventListener("click", () => pull(true));
    actions.append(re);
    head.append(actions);

    const brands = data.brands || [];
    // The site says how much was read; an older server does not send it, so fall back to words that claim no more.
    if (data.coverage?.text) panel.append(el("div", "note", data.coverage.text + (data.coverage.failed_at ? " The latest re-print failed." : "")));
    if (!brands.length) { panel.append(el("div", "empty", (data.coverage?.empty || "No deals found in the captions that were read.") + " Instagram's own Paid partnership label is not something Sponsorprint can see.")); }
    else {
      const list = el("div", "list");
      for (const b of brands) {
        const row = el("div", "row");
        const line = el("div", "line");
        const site = b.website ? safeUrl(b.website) : null;
        line.append(site ? link("brand", b.brand, site) : el("span", "brand", b.brand));
        line.append(el("span", "when", fmtDay(b.last_seen)));
        row.append(line);
        const tags = el("div", "tags");
        if (b.category && b.category !== "Other") tags.append(el("span", "tag", b.category));
        tags.append(el("span", "tag", `${b.deals} deal${b.deals === 1 ? "" : "s"}`));
        if (b.type_label) tags.append(el("span", b.type === "Sponsored" ? "tag hi" : "tag", b.type_label));
        else if (b.confidence) tags.append(el("span", b.confidence === "High" ? "tag hi" : "tag", b.confidence));
        if (b.repeat_partner) tags.append(el("span", "tag rep", "repeat partner"));
        const ev = b.evidence_url ? safeUrl(b.evidence_url) : null;
        if (ev) { const a = link("ev", "see the post", ev); if (b.evidence_title) a.title = b.evidence_title; tags.append(a); }
        row.append(tags);
        list.append(row);
      }
      panel.append(list);
    }
    panel.append(el("div", "foot", "Saved to Sponsorprint and your sheet feed."));
  }

  function tsv() {
    const c = data?.creator || {};
    const t = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ");
    const day = (iso) => (iso ? String(iso).slice(0, 10) : "");
    const head = ["Creator", "Handle", "Followers", "Brand", "Type", "Brand category", "Deals", "Confidence", "First deal", "Last deal", "Repeat partner", "Evidence post", "Evidence link", "Brand website", "Print"];
    const rows = (data?.brands || []).map((b) => [c.name, `@${c.handle}`, c.followers ?? "", b.brand, b.type_label || "", b.category || "", b.deals, b.confidence || "", day(b.first_seen), day(b.last_seen), b.repeat_partner ? "Yes" : "", b.evidence_title || "", b.evidence_url || "", b.website || "", data.print_url || ""]);
    return [head, ...rows].map((r) => r.map(t).join("\t")).join("\n");
  }

  // ---------------------------------------------------------------- render: scout card
  let cardSig = "";
  function renderCard() {
    const show = connected && scoutAllowed && scoutOn && !open;
    card.style.display = show ? "flex" : "none";
    if (!show) { cardSig = ""; return; }
    // Asked to redraw twice a second: rebuild only when what it shows has changed, so a
    // "Copied" label or a text selection is not wiped mid-click.
    const sig = JSON.stringify([visible.map((v) => [v.handle, known.has(v.handle) ? 1 : (tries.get(v.handle) || 0) >= RETRIES ? 2 : 0]), budget, scoutNote, pausedUntil > Date.now(), cardOpen]);
    if (sig === cardSig) return;
    cardSig = sig;
    card.replaceChildren();

    // One row per creator on screen, in page order. Emails first; then, so a single creator on a
    // Reel never looks blank, the top names that were checked and have none.
    const seen = new Set(); const withMail = []; const rest = [];
    for (const v of visible) {
      if (seen.has(v.handle)) continue; seen.add(v.handle);
      const r = known.get(v.handle);
      if (r?.emails?.length) withMail.push({ handle: v.handle, r });
      else rest.push({ handle: v.handle, r });
    }
    const rows = withMail.slice(0, CARD_ROWS);
    for (const x of rest) { if (rows.length >= Math.max(3, Math.min(CARD_ROWS, withMail.length))) break; rows.push(x); }

    const head = el("button", cardOpen ? "chead" : "chead min"); head.type = "button";
    head.title = cardOpen ? "Fold the list away" : "Show the list";
    head.addEventListener("click", () => { cardOpen = !cardOpen; try { chrome.storage.local.set({ scoutCard: cardOpen ? "open" : "min" }); } catch { /* reloaded extension */ } renderCard(); });
    const eyebrow = el("div", "eyebrow");
    eyebrow.append(el("span", null, cardOpen ? "Scout · emails in bios" : `Scout · ${withMail.length} with email on screen`));
    const limitHit = budget && (budget.limited || budget.left <= 0);
    const right = el("span", null, `${budget ? (limitHit ? "limit reached" : cardOpen ? `${budget.left} left this hour` : `${budget.left} left`) : ""} ${cardOpen ? "▾" : "▴"}`.trim());
    eyebrow.append(right);
    head.append(eyebrow);
    card.append(head);
    if (!cardOpen) return;
    const body = el("div", "cbody");
    card.append(body);

    if (!rows.length) body.append(el("div", "empty", "Scroll the Reels tab, a search, or any list of names. Creators with an email in their bio show up here."));
    for (const { handle, r } of rows) {
      const who = el("div", "who");
      const line = el("div", "line");
      line.append(link("handle", `@${handle}`, `https://www.instagram.com/${handle}/`));
      const right = el("span", "count", r?.followers ? `${fmtNum(r.followers)} followers` : "");
      line.append(right);
      who.append(line);
      if (!r) { who.append(el("div", "quiet", (tries.get(handle) || 0) >= RETRIES ? "could not check this one" : pausedUntil > Date.now() ? "waiting for the hourly limit" : "checking")); body.append(who); continue; }
      const sum = core.summarize(r);
      // how their recent posts did: views per Reel, and likes and comments per carousel
      const rc = core.reach(r);
      // One line each: how many posts it covers, the headline number, then the rest. Spaces inside
      // a part do not break, so a narrow card wraps between the two parts and never cuts a number.
      const nb = (s) => String(s).replace(/ /g, " ");
      const statLine = (part) => {
        const d = el("div", "stat"); const v = el("span", "sv");
        v.append(el("b", null, nb(part.main)));
        if (part.rest) v.append(el("span", "sr", ` · ${nb(part.rest)}`));
        d.append(el("span", "sl", part.label), v);
        return d;
      };
      if (rc.reels) who.append(statLine(rc.reels));
      if (rc.carousels) who.append(statLine(rc.carousels));
      if (!r.emails?.length) who.append(el("div", "quiet", sum.label));
      for (const e of (r.emails || []).slice(0, 2)) {
        const s = core.summarize({ emails: [e] });
        const mail = el("div", "mail");
        const mk = el("span", `mk ${s.tone}`); mk.title = s.label;
        const addr = el("span", "addr", e.address); addr.title = e.address;
        const copy = el("button", "btn tiny", "Copy"); copy.type = "button";
        copy.addEventListener("click", async () => { copy.textContent = (await copyText(e.address)) ? "Copied" : "Blocked"; setTimeout(() => { copy.textContent = "Copy"; }, 1400); });
        mail.append(mk, addr, copy);
        who.append(mail);
      }
      const tags = el("div", "tags");
      if (r.emails?.length) tags.append(el("span", sum.tone === "good" ? "tag hi" : sum.tone === "own" ? "tag rep" : "tag warn", sum.label));
      if (rc.ratio) {
        const t = el("span", rc.ratio.strong ? "tag hi" : rc.ratio.skewed ? "tag warn" : "tag", rc.ratio.label);
        t.title = rc.ratio.strong ? "Average and median Reel views are both at least 30% of followers" : rc.ratio.skewed ? "The average clears 30% of followers but the median does not: one or two Reels carry it" : "Average Reel views compared with followers";
        tags.append(t);
      }
      if (r.emails?.length && sum.managed && sum.tone !== "warn") tags.append(el("span", "tag warn", "management in bio"));
      const pu = r.printed && r.print_url ? safeUrl(r.print_url) : null;
      if (pu) tags.append(link("ev", "open print", pu));
      if (tags.childNodes.length) who.append(tags);
      body.append(who);
    }
    card.append(el("div", "cfoot", scoutNote || "Reads only the names on your screen. An email shows only if it is typed in the bio. Reel views include paid views, and Facebook views when the Reel is posted there too."));
  }

  // ---------------------------------------------------------------- print button: data flow (same as the YouTube button)
  function stopPoll() { if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; } }
  function apply(r, mine) {
    if (mine !== token) return false;
    if (r.status === 401) { state = { kind: "disconnected" }; data = null; render(); return false; }
    if (!r.ok) { state = { kind: "error", message: r.error }; render(); return false; }
    data = r;
    return true;
  }

  // Runs when a profile opens. Database lookup only.
  async function check() {
    const mine = token; const ref = current.ref;
    const hit = cache.get(ref);
    if (hit && Date.now() - hit.at < CACHE_MS) { data = hit.data; state = { kind: data.scanning ? "printing" : data.printed ? "ready" : "none" }; render(); if (data.scanning) poll(ref, null, Date.now()); return; }
    state = { kind: "loading" }; data = null; render();
    const r = await send({ type: "check", platform: "instagram", handle: ref });
    if (!apply(r, mine)) return;
    cache.set(ref, { at: Date.now(), data: r });
    if (r.scanning) { state = { kind: "printing" }; render(); poll(ref, null, Date.now()); return; }
    state = { kind: r.printed ? "ready" : "none" }; render();
  }

  // The click. This is the only place a scan can start.
  async function pull(force) {
    const mine = token; const ref = current.ref;
    stopPoll();
    state = { kind: "printing", note: "starting" }; open = true; render();
    const r = await send({ type: "pull", platform: "instagram", handle: ref, force });
    if (mine !== token) return;
    if (r.status === 401) { state = { kind: "disconnected" }; open = false; render(); return; }
    if (!r.ok) { state = { kind: "error", message: r.error }; render(); return; }
    cache.delete(ref);
    const canonical = r.handle || ref;
    if (r.cached) { await load(canonical, mine); return; }
    state = { kind: "printing" }; render();
    poll(canonical, r.jobId, Date.now());
  }

  async function load(ref, mine) {
    const r = await send({ type: "check", platform: "instagram", handle: ref });
    if (!apply(r, mine)) return;
    cache.set(current.ref, { at: Date.now(), data: r });
    state = { kind: r.printed ? "ready" : "none" }; render();
  }

  function poll(ref, jobId, started) {
    const mine = token;
    stopPoll();
    pollTimer = setTimeout(async () => {
      if (mine !== token) return;
      const r = await send({ type: "check", platform: "instagram", handle: ref, job: jobId || undefined });
      if (mine !== token) return;
      if (r.status === 401) { state = { kind: "disconnected" }; render(); return; }
      if (r.ok && r.failed) { state = { kind: "error", message: r.failed }; render(); return; }
      if (r.ok && !r.scanning && r.printed) { data = r; cache.set(current.ref, { at: Date.now(), data: r }); state = { kind: "ready" }; render(); return; }
      if (Date.now() - started > POLL_MAX_MS) { state = { kind: "error", message: "Still printing. It is taking longer than usual, so it will be in Sponsorprint and your sheet when it finishes." }; render(); return; }
      poll(ref, jobId, started);
    }, POLL_MS);
  }

  async function onPill() {
    if (state.kind === "disconnected") { send({ type: "open" }); return; }
    if (state.kind === "loading") return;
    if (state.kind === "printing" || state.kind === "error") { open = !open; render(); return; }
    if (state.kind === "ready" && data && !data.locked) { open = !open; render(); return; }
    // no print yet, or one this account has not opened (opening a cached print is free)
    pull(false);
  }

  // ---------------------------------------------------------------- scout: which names are on screen
  function inView(node) {
    if (!node || !node.isConnected) return null;
    if (typeof node.checkVisibility === "function" && !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
    const r = node.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    if (r.bottom < 0 || r.right < 0 || r.top > window.innerHeight || r.left > window.innerWidth) return null;
    return r;
  }

  // Is this name really on screen, or is something (an open post, a pop-up) covering it?
  // Ask the browser what is at the middle of the name: it must be the name's own link, or
  // something the link sits inside. This needs no knowledge of how Instagram builds its pop-ups.
  function onTop(link, r) {
    const x = Math.min(window.innerWidth - 1, Math.max(0, r.left + r.width / 2));
    const y = Math.min(window.innerHeight - 1, Math.max(0, r.top + r.height / 2));
    const top = document.elementFromPoint(x, y);
    return !!top && (link.contains(top) || top.contains(link));
  }

  function readScreen() {
    const kind = core.pageKind(location.pathname);
    if (kind === "private") return [];
    const seen = [];
    for (const n of core.collectNames(document, location.origin)) {
      const r = inView(n.anchor);
      if (r && onTop(n.link, r)) seen.push(n);
    }
    // an open post lists its author first and then the commenters: keep the first few names only
    const out = core.worthChecking(seen, kind, false);
    // On a profile the creator's own name is a heading, not a link: the address bar says who it is.
    if (current) out.unshift({ handle: current.ref, anchor: null, link: null });
    return out;
  }

  function scan() {
    if (dead) return;
    if (scoutOn && Date.now() - scoutSince >= SCOUT_MAX_MS) { setScout(false); return; }   // left on: switch it off
    if (!scoutOn || !connected || !scoutAllowed || document.hidden) { if (visible.length) { visible = []; drawMarks(); } return; }
    visible = readScreen();
    const now = Date.now();
    const here = new Set(visible.map((v) => v.handle));
    for (const h of [...firstSeen.keys()]) if (!here.has(h)) firstSeen.delete(h);
    for (const h of here) if (!firstSeen.has(h)) firstSeen.set(h, now);
    drawMarks();
    renderCard();
    ask();
  }

  // ---------------------------------------------------------------- scout: ask Sponsorprint
  async function ask() {
    const now = Date.now();
    if (inFlight || now < pausedUntil || now - lastSent < GAP_MS) return;
    const want = [];
    for (const v of visible) {
      const h = v.handle;
      if (known.has(h) || want.includes(h) || (tries.get(h) || 0) >= RETRIES) continue;
      if (now - (firstSeen.get(h) || now) < DWELL_MS) continue;
      want.push(h);
      if (want.length >= BATCH) break;
    }
    if (!want.length) return;
    inFlight = true; lastSent = now;
    const r = await send({ type: "bio", handles: want });
    inFlight = false;
    if (dead) return;
    if (r.status === 401) { connected = false; scoutNote = null; update(true); return; }
    if (r.status === 403) { scoutAllowed = false; render(); drawMarks(); return; }
    if (!r.ok) { for (const h of want) tries.set(h, (tries.get(h) || 0) + 1); scoutNote = r.error || "Could not reach Sponsorprint. Trying again."; renderCard(); return; }
    scoutNote = null;
    budget = r.budget || budget;
    let limited = false;
    for (const row of r.results || []) {
      if (!row?.handle) continue;
      if (row.state === "ok" || row.state === "none") known.set(row.handle, row);
      else { tries.set(row.handle, (tries.get(row.handle) || 0) + (row.state === "pending" ? 1 : 0)); if (row.state === "limit") limited = true; }
    }
    if (limited) { pausedUntil = Date.now() + LIMIT_PAUSE_MS; scoutNote = "The hourly lookup limit is reached, so prints keep working. New names are checked again in a few minutes; names already checked still show."; }
    drawMarks();
    renderCard();
  }

  // ---------------------------------------------------------------- scout: markers beside names
  function drawMarks() {
    const wanted = new Map(); const links = new Map();
    if (scoutOn && connected && scoutAllowed) {
      for (const v of visible) {
        if (!v.anchor || wanted.has(v.anchor)) continue;
        const r = known.get(v.handle);
        if (r?.emails?.length) { wanted.set(v.anchor, v.handle); links.set(v.anchor, v.link); }
      }
    }
    // Instagram recycles list rows, so the same element can show a different name a moment later.
    for (const [anchor, m] of marks) if (wanted.get(anchor) !== m.handle) { m.node.remove(); marks.delete(anchor); }
    for (const [anchor, handle] of wanted) {
      if (marks.has(anchor)) continue;
      const r = known.get(handle); const sum = core.summarize(r);
      const node = el("button", `m ${sum.tone === "good" ? "" : sum.tone}`.trim()); node.type = "button";
      node.append(envelope());
      node.setAttribute("aria-label", `${sum.label}: ${sum.email}. Click to copy.`);
      node.addEventListener("click", async (e) => { e.preventDefault(); e.stopPropagation(); const ok = await copyText(sum.email); showTip(node, handle, ok ? "Copied" : "Copy blocked"); });
      node.addEventListener("mouseenter", () => showTip(node, handle, null));
      node.addEventListener("mouseleave", () => { tip.style.display = "none"; });
      lroot.append(node);
      marks.set(anchor, { node, handle, link: links.get(anchor) || null, x: NaN, y: NaN });
    }
    const any = marks.size > 0;
    if (any && !layer.isConnected && document.body) document.body.appendChild(layer);
    layer.style.display = any ? "block" : "none";
    if (any) place(); else tip.style.display = "none";
  }

  // The marker sits just above the end of the name, like a notification dot, so it does not
  // cover whatever comes next on the line (a Follow button, a date).
  function place() {
    for (const [anchor, m] of marks) {
      const r = inView(anchor);
      if (!r) { if (m.node.style.display !== "none") m.node.style.display = "none"; continue; }
      // a verified tick lives inside the same link, just after the name: go past it
      let right = r.right;
      const lr = m.link && m.link !== anchor && m.link.isConnected ? m.link.getBoundingClientRect() : null;
      if (lr && lr.right >= r.right && lr.right - r.right <= 28) right = lr.right;
      let x = Math.round(right - 10); const y = Math.round(Math.max(2, r.top - 13));
      if (x + 16 > window.innerWidth - 2) x = Math.round(window.innerWidth - 18);
      if (m.node.style.display === "none") m.node.style.display = "flex";
      if (x !== m.x || y !== m.y) { m.x = x; m.y = y; m.node.style.transform = `translate(${x}px,${y}px)`; }
    }
  }
  // Names move when the page scrolls: keep the markers glued to them.
  function tick() { if (dead) return; if (marks.size) place(); frame = requestAnimationFrame(tick); }

  function showTip(node, handle, flash) {
    const r = known.get(handle); if (!r) return;
    tip.replaceChildren();
    const top = el("div"); top.append(el("b", null, `@${handle}`)); if (r.followers) top.append(el("span", "q", ` · ${fmtNum(r.followers)} followers`));
    tip.append(top);
    for (const e of (r.emails || []).slice(0, 3)) { const s = core.summarize({ emails: [e] }); const line = el("div"); line.append(el("span", "a", e.address), el("span", "q", ` · ${s.label}`)); tip.append(line); }
    const rc = core.reach(r);
    if (rc.reels) tip.append(el("div", "q", `${rc.reels.tip}${rc.ratio ? ` · ${rc.ratio.label}` : ""}`));
    if (r.managed) tip.append(el("div", "q", "Management mentioned in bio"));
    tip.append(el("div", "q", flash || "Click to copy"));
    tip.style.display = "block";
    const b = node.getBoundingClientRect(); const w = tip.offsetWidth || 240; const h = tip.offsetHeight || 60;
    const x = Math.max(8, Math.min(window.innerWidth - w - 8, b.left + 9 - w / 2));
    const y = b.top - h - 8 < 8 ? b.bottom + 8 : b.top - h - 8;
    tip.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }

  // ---------------------------------------------------------------- scout: the switch
  function runScout() {
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    cancelAnimationFrame(frame);
    if (scoutOn && connected && scoutAllowed) { scanTimer = setInterval(scan, SCAN_MS); frame = requestAnimationFrame(tick); scan(); }
    else { visible = []; firstSeen.clear(); drawMarks(); }
  }
  function setScout(on) {
    scoutOn = !!on; scoutSince = scoutOn ? Date.now() : 0;
    try { chrome.storage.local.set({ scoutOn, scoutOnAt: scoutSince }); } catch { /* reloaded extension */ }
    runScout(); render();
  }

  // ---------------------------------------------------------------- navigation (Instagram is a single-page app)
  async function update(force) {
    if (dead) return;
    const ref = core.handleFromPath(location.pathname);
    const changed = (ref || null) !== (current?.ref || null);
    if (!changed && !force) return;
    current = ref ? { ref } : null; token++; stopPoll(); open = false; data = null;
    const s = await send({ type: "status", live: false });
    if (dead) return;
    connected = !!s?.connected;
    // The extension can be updated before the site is. Until the site says it understands
    // Instagram, stay out of the way: an older site would read an Instagram handle as a YouTube one.
    const ready = connected && !!s?.ig;
    scoutAllowed = ready && !!s?.scout;
    if (!current || (connected && !ready)) state = { kind: "hidden" };
    else if (!connected) state = { kind: "disconnected" };
    runScout();
    render();
    if (current && ready) check();
  }

  window.addEventListener("popstate", () => update(false));
  let lastUrl = location.href;
  setInterval(() => { if (dead) return; if (location.href !== lastUrl) { lastUrl = location.href; update(false); } }, 800);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) scan(); });
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.scoutOn || changes.scoutOnAt) chrome.storage.local.get(["scoutOn", "scoutOnAt"]).then((v) => { const on = liveOn(v); scoutSince = Number(v?.scoutOnAt) || 0; if (on !== scoutOn) { scoutOn = on; runScout(); render(); } }, () => {});
      if (changes.spKey) { cache.clear(); known.clear(); tries.clear(); update(true); }
      else if ((changes.spScout && !!changes.spScout.newValue !== scoutAllowed) || changes.spIg) update(true);
    });
    chrome.storage.local.get(["scoutOn", "scoutOnAt", "scoutCard"]).then((v) => { scoutOn = liveOn(v); scoutSince = Number(v?.scoutOnAt) || 0; cardOpen = v?.scoutCard !== "min"; update(true); }, () => update(true));
  } catch { update(true); }
})();
