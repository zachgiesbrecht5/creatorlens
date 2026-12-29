import { describe, it, expect } from "vitest";
import {
  acquirePlays, addWorkdays, askIn, blockedBy, clashChecks, logContact, bookChecks, comebackPlays, comparePlays, draftFlags, dueBucket, exclusion, expandPlays, growPlays, inboxTwins, outreachCheck, parseExclusions, playFlow, replyPlays, termPlays, trackerCreators, wonBy, workday,
  type CheckInput, type PlayCreator, type PlayDeal, type PlayThread, type Spender, type BookRow, type Term, type TrackerLite, type TwinDeal,
} from "./plays";

// Every brand, person and amount below is made up.
const today = "2027-01-06";                                                              // a Wednesday
const creators: PlayCreator[] = [
  { id: "a", name: "Ana Reyes", manager_id: "m1", active: true }, { id: "b", name: "Ben Okoro", manager_id: "m2", active: true },
  { id: "x", name: "Xena Marsh", manager_id: "m1", active: false },
];
const deal = (o: Partial<PlayDeal> & { id: string; brand: string }): PlayDeal => ({ roster_creator_id: "a", owner_id: "m1", stage: "paid_out", rate: 5000, currency: "USD", booked_at: null, booked_month: null, project_month: null, live_at: null, accepted_at: null, last_activity_at: null, created_at: "2026-01-01T00:00:00Z", ...o });
const thread = (o: Partial<PlayThread> & { thread_id: string }): PlayThread => ({ roster_creator_id: "a", project_id: null, owner_id: "m1", brand: "Northwind", counterpart: "northwind.test", subject: "Re: Northwind x Ana", messages: 4, last_inbound_at: null, last_outbound_at: null, ...o });
const term = (o: Partial<Term> & { id: string; kind: Term["kind"] }): Term => ({ roster_creator_id: "a", brand: "Purrfect", what: "Cat food", rivals: [], keywords: [], starts_on: null, ends_on: null, basis: "signed", ...o });
const row = (o: Partial<TrackerLite>): TrackerLite => ({ tab: "outreach", brand_key: "northwind", domain: null, date_sent: null, sent_by: null, creator: null, contact_email: null, status: null, ...o });
const base = { creators, ownerFallback: "m1" };

describe("days", () => {
  it("moves weekends to Monday and counts working days", () => {
    expect(workday("2027-01-09")).toBe("2027-01-11"); expect(workday("2027-01-10")).toBe("2027-01-11"); expect(workday("2027-01-08")).toBe("2027-01-08");
    expect(workday("2027-01-01")).toBe("2027-01-04"); expect(workday("2026-12-25")).toBe("2026-12-28"); expect(addWorkdays("2026-12-31", 1)).toBe("2027-01-04");
    expect(addWorkdays("2027-01-08", 1)).toBe("2027-01-11"); expect(addWorkdays("2027-01-06", 5)).toBe("2027-01-13");
  });
  it("orders by date, then money in writing, then size", () => {
    const p = (due_on: string | null, amount: number | null, amount_basis: any, currency = "USD") => ({ due_on, amount, amount_basis, currency });
    const list = [p("2027-02-20", 90000, "signed"), p(today, 1000, "asked"), p(today, 500, "offered"), p(today, 9000, "offered"), p("2027-01-08", 20000, "none"), p("2026-12-30", 100, "signed")];
    expect(list.sort((a, b) => comparePlays(a, b, today)).map((x) => x.amount)).toEqual([9000, 500, 100, 1000, 20000, 90000]);
    expect([dueBucket("2027-01-01", today), dueBucket("2027-01-09", today), dueBucket("2027-01-13", today), dueBucket("2027-01-20", today), dueBucket(null, today)]).toEqual([0, 1, 2, 3, 4]);
  });
});

describe("exclusivity", () => {
  const terms = [term({ id: "t1", kind: "exclusivity", rivals: ["Meowly", "Kibble King"], keywords: ["cat food"], starts_on: "2026-12-15", ends_on: "2027-04-18" })];
  it("blocks named rivals and the category, never the brand itself, and only while it runs", () => {
    expect(blockedBy(terms, "a", "Meowly", today)?.id).toBe("t1");
    expect(blockedBy(terms, "a", "Whisker Co", today, "Pets, cat food delivery")?.id).toBe("t1");
    expect(blockedBy(terms, "a", "Whisker Co", today, "Pets")).toBeNull();
    expect(blockedBy(terms, "a", "Purrfect", today)).toBeNull();
    expect(blockedBy(terms, "b", "Meowly", today)).toBeNull();
    expect(blockedBy(terms, "a", "Meowly", "2027-04-19")).toBeNull();
    expect(blockedBy(terms, "a", "Meowly", "2026-12-14")).toBeNull();
  });
});

describe("pitches an agreement has closed", () => {
  const terms = [term({ id: "t1", kind: "exclusivity", rivals: ["Meowly", "HomeLock"], keywords: ["cat food"], starts_on: "2026-12-15", ends_on: "2027-04-18" })];
  const run = (o: any = {}) => clashChecks({ ...base, threads: [], deals: [], tracker: [], terms, ...o }, today);
  it("warns about the answer before anyone says yes to it", () => {
    const log = [row({ brand: "Meowly Treats", brand_key: "meowlytreats", date_sent: "2026-12-08", creator_ids: ["a"] }), row({ brand: "Meowly Treats", brand_key: "meowlytreats", date_sent: "2026-11-20", creator_ids: ["a"] }), row({ brand: "Meowly", brand_key: "meowly", date_sent: "2026-12-08", creator_ids: ["b"] }), row({ brand: "Home Extension", brand_key: "homeextension", date_sent: "2026-12-08", creator_ids: ["a"] })];
    expect(run({ tracker: log })).toEqual([{ key: "clash:a|meowlytreats", owner_id: "m1", roster_creator_id: "a", project_id: null, title: "Meowly Treats got a pitch for Ana on Dec 8", detail: "The Purrfect agreement closes cat food until Apr 18. If they answer, offer dates after that, or somebody else." }]);
    expect(run({ tracker: [{ ...log[0], date_sent: "2026-09-01" }] })).toEqual([]);
    expect(run({ threads: [thread({ thread_id: "t", brand: "Meowly", last_outbound_at: "2027-01-02T10:00:00Z", owner_id: "m9" })] })).toMatchObject([{ owner_id: "m9", title: "Meowly got a pitch for Ana on Jan 2" }]);
    expect(run({ deals: [deal({ id: "d1", brand: "Meowly", stage: "negotiating" })], tracker: log.slice(0, 1) }).map((x) => [x.project_id, x.title])).toEqual([["d1", "Meowly x Ana clashes with the Purrfect agreement"], [null, "Meowly Treats got a pitch for Ana on Dec 8"]]);
  });
});

describe("the do-not-pitch tabs", () => {
  it("reads both layouts", () => {
    expect(exclusion({ tab: "exclude", domain: null, status: "Tue Jul 15 2025 00:00:00 GMT-0500 (Central Daylight Time)", sent_by: "EXCLUDE", creator: "Outbound" })).toEqual({ verdict: "exclude", domain: null, replied: "2025-07-15" });
    expect(exclusion({ tab: "exclude", domain: null, status: "FAIR GAME", sent_by: "northwind.test", creator: "FAIR GAME" })).toEqual({ verdict: "fair", domain: "northwind.test", replied: null });
    expect(exclusion({ tab: "exclude", domain: null, status: null, sent_by: "FAIR GAME", creator: "Outbound" })?.verdict).toBe("fair");
    expect(exclusion({ tab: "exclude", domain: "north.test", status: "EXCLUDE", sent_by: null, creator: "Ana", notes: "Last replied 2026-01-09" })).toEqual({ verdict: "exclude", domain: "north.test", replied: "2026-01-09" });
    expect(exclusion({ tab: "outreach", domain: null, status: "Interested", sent_by: null, creator: null })).toBeNull();
  });
  it("reads an exclusion tab by its own headings, wherever they start", () => {
    const rows = parseExclusions([["MASTER LIST"], ["Last updated: 2026-03-12 | Combined from two people"], [], ["DO NOT CONTACT (2 brands)"], ["Company", "Domain", "Status", "Source", "Creator(s) Pitched", "Contacted By", "Total Threads", "Last Reply Date", "Reply Contact", "Reply Email"],
      ["Northwind", "https://www.northwind.test/", "EXCLUDE", "Outbound", "Ana, Ben", "Kim", "3", "Thu Feb 19 2026 00:00:00 GMT-0600 (Central Standard Time)", "Maya", "maya@northwind.test"], ["FAIR GAME (1 brand)"], ["Company", "Domain", "Status"], ["Harbor", "harbor.test", "FAIR GAME"]]);
    expect(rows).toEqual([{ brand: "Northwind", domain: "northwind.test", status: "EXCLUDE", creator: "Ana, Ben", contact_email: "maya@northwind.test", replied: "2026-02-19" }, { brand: "Harbor", domain: "harbor.test", status: "FAIR GAME", creator: null, contact_email: null, replied: null }]);
    expect(parseExclusions([["Key", "Company", "Domain", "Status", "", "", "Source Tab(s)", "Original columns ->"], ["northwind", "Northwind", "northwind.test", "EXCLUDE", "", "", "Master", "EXCLUDE"]])[0]).toMatchObject({ brand: "Northwind", status: "EXCLUDE", replied: null });
  });
  it("knows who a cell is about, even when two creators share a name", () => {
    const roster = [{ id: "mr", name: "Milo Reed", handle: "miloreed", aliases: ["Milo"] }, { id: "tm", name: "TeaMilo", handle: "teamilo_", aliases: ["Tea Milo"] }, { id: "js", name: "June Sato", handle: "ok.june", aliases: ["June"] }];
    expect(trackerCreators("TeaMilo", roster)).toEqual(["tm"]); expect(trackerCreators("Milo", roster)).toEqual(["mr"]);
    expect(trackerCreators("Milo, June", roster)).toEqual(["mr", "js"]); expect(trackerCreators("@ok.june + @teamilo_", roster)).toEqual(["js", "tm"]); expect(trackerCreators("", roster)).toEqual([]);
  });
});

describe("before you write", () => {
  const ana = { id: "a", name: "Ana Reyes", active: true };
  const ask = (o: Partial<CheckInput>) => outreachCheck({ today, creator: ana, brand: "Northwind", terms: [], threads: [], tracker: [], drafts: [], addresses: [], teamDomains: ["house.test"], ...o });
  const codes = (r: ReturnType<typeof ask>) => r.lines.map((l) => l.code);
  it("is clear when nothing is on file", () => { expect(ask({ email: "maya@northwind.test" })).toEqual({ level: "clear", lines: [] }); });
  it("stops a creator who left, a pitch list no, and a closed category", () => {
    expect(ask({ creator: { id: "x", name: "Xena Marsh", active: false, left_on: "2026-12-16" } })).toEqual({ level: "stop", lines: [{ level: "stop", code: "left_creator", text: "Xena Marsh has left Rootfor (Dec 16)." }] });
    expect(codes(ask({ creator: { ...ana, avoid: ["Northwind"] } }))).toEqual(["avoid"]);
    const r = ask({ brand: "Meowly", terms: [term({ id: "t", kind: "exclusivity", what: "Cat food", rivals: ["Meowly"], ends_on: "2027-04-18", source_url: "u" })] });
    expect(r.level).toBe("stop"); expect(r.lines[0]).toMatchObject({ code: "exclusive", url: "u", text: "Ana is closed to cat food until Apr 18 (Purrfect agreement)." });
    expect(ask({ brand: "Meowly", terms: [term({ id: "t", kind: "exclusivity", rivals: ["Meowly"], basis: "draft" })] }).level).toBe("look");
  });
  it("stops bad, bounced, departed and in-house addresses, and flags shared inboxes and odd domains", () => {
    expect(codes(ask({ email: "maya@northwind" }))).toEqual(["bad_address"]);
    expect(codes(ask({ email: "vic@house.test" }))).toEqual(["own_address"]);
    expect(codes(ask({ email: "no-reply@northwind.test" }))).toEqual(["no_reply"]);
    expect(codes(ask({ email: "maya@northwind.test", addresses: [{ email: "maya@northwind.test", state: "bounced", seen_at: "2026-12-20" }] }))).toEqual(["bounced"]);
    expect(ask({ email: "maya@northwind.test", addresses: [{ email: "maya@northwind.test", state: "left" }] }).level).toBe("stop");
    expect(codes(ask({ email: "hello@northwind.test" }))).toEqual(["generic"]);
    expect(ask({ email: "maya@agency.test", brandDomains: ["www.northwind.test"] })).toMatchObject({ level: "look", lines: [{ code: "other_domain" }] });
    expect(ask({ email: "maya@us.northwind.test", brandDomains: ["northwind.test"] }).level).toBe("clear");
  });
  it("stops a second email the same day and a repeat pitch, and lets an old one through", () => {
    expect(codes(ask({ tracker: [row({ date_sent: today, sent_by: "Kim", creator: "@ben" })] }))).toEqual(["today"]);
    expect(codes(ask({ email: "maya@northwind.test", tracker: [row({ date_sent: "2026-12-01", sent_by: "Kim", creator: "@ben", contact_email: "maya@northwind.test" })] }))).toEqual(["same_person"]);
    expect(codes(ask({ tracker: [row({ date_sent: "2026-12-01", sent_by: "Kim", creator: "Ana Reyes" })] }))).toEqual(["pitched"]);
    expect(ask({ tracker: [row({ date_sent: "2026-12-01", sent_by: "Kim", creator: "Ben" })] })).toMatchObject({ level: "look", lines: [{ code: "pitched_other" }] });
    expect(ask({ tracker: [row({ date_sent: "2026-08-01", sent_by: "Kim", creator: "Ana" })] }).level).toBe("clear");
    expect(codes(ask({ tracker: [row({ date_sent: "2026-08-01", last_touch: "2026-11-20", sent_by: "Kim", creator: "Ana" })] }))).toEqual(["pitched"]);      // the follow-up counts
    // a log row that carries the email's subject where the brand should be is still found by the address
    expect(codes(ask({ email: "jo@northwind.test", tracker: [row({ brand_key: "anaxnorthwindspring", domain: "northwind.test", date_sent: "2026-12-20", sent_by: "Kim", creator: "Ana" })] }))).toEqual(["pitched"]);
  });
  it("points at the conversation that's already going, whoever's it is", () => {
    const t = thread({ thread_id: "t1", last_inbound_at: "2026-12-28T10:00:00Z", last_outbound_at: "2026-12-29T10:00:00Z", url: "link" });
    expect(ask({ threads: [{ ...t, ownerName: "Kim" }] })).toMatchObject({ level: "stop", lines: [{ code: "live_talk", url: "link", text: "Already talking about Ana: last email Dec 29, Kim's thread. Reply there instead." }] });
    expect(ask({ threads: [{ ...t, roster_creator_id: "b", creatorName: "Ben Okoro" }] })).toMatchObject({ level: "look", lines: [{ code: "other_talk" }] });
    expect(codes(ask({ threads: [{ ...t, last_inbound_at: null }] }))).toEqual(["pitched"]);      // we wrote and they never did: a pitch, not a conversation
  });
  it("respects the do-not-pitch list and lets fair-game brands through", () => {
    const no = ask({ tracker: [row({ tab: "exclude", status: "Tue Jul 15 2025 00:00:00 GMT-0500", sent_by: "EXCLUDE", creator: "Outbound" })] });
    expect(no).toMatchObject({ level: "stop", lines: [{ code: "do_not_pitch" }] }); expect(no.lines[0].text).toContain("Jul 15, 2025");
    expect(ask({ tracker: [row({ tab: "exclude", status: "FAIR GAME", sent_by: "northwind.test", creator: "FAIR GAME" })] }).level).toBe("clear");
  });
  it("sees drafts and scheduled emails", () => {
    const d = { to_email: "maya@northwind.test", brand: "Northwind", roster_creator_id: "a", written_at: "2026-12-20T00:00:00Z", who: "Kim" };
    expect(ask({ drafts: [d] })).toMatchObject({ level: "look", lines: [{ code: "draft" }] });
    expect(ask({ drafts: [d, { ...d, send_at: "2027-01-07T15:00:00Z" }] })).toMatchObject({ level: "stop", lines: [{ code: "scheduled" }] });
  });
});

describe("drafts that need a look", () => {
  const ctx = { today, formers: [{ name: "Xena Marsh", handle: "xenamarsh" }], threads: [thread({ thread_id: "t1", last_inbound_at: "2027-01-05T10:00:00Z", last_outbound_at: "2027-01-02T10:00:00Z" })], addresses: [{ email: "gone@northwind.test", state: "left" }], twins: 1, teamDomains: ["house.test"], terms: [] };
  const draft = (o: any) => ({ id: "d", thread_id: null, to: ["maya@northwind.test"], subject: "@anareyes x Northwind", body: "Hi Maya, Ana films quick kitchen videos.", written_at: "2027-01-03T10:00:00Z", send_at: null, roster_creator_id: "a", brand: "Northwind", ...o });
  const codes = (o: any, c: any = {}) => draftFlags(draft(o), { ...ctx, ...c }).map((f) => f.code);
  it("passes a clean one", () => { expect(codes({})).toEqual([]); });
  it("catches what shouldn't go out", () => {
    expect(codes({ body: "Would love to introduce @xenamarsh" })).toEqual(["left_creator"]);
    expect(codes({ body: "Hi [Name], Ana films" })).toEqual(["blanks"]);
    expect(codes({ to: [] })).toEqual(["no_recipient"]);
    expect(codes({ to: ["gone@northwind.test"] })).toEqual(["dead_address"]);
    expect(codes({ to: ["ana@house.test"] })).toEqual(["own_address"]);
    expect(codes({ thread_id: "t1" })).toEqual(["outdated"]);
    expect(codes({ thread_id: "t1", written_at: "2027-01-01T10:00:00Z" }, { threads: [thread({ thread_id: "t1", last_inbound_at: "2026-12-30T10:00:00Z", last_outbound_at: "2027-01-02T10:00:00Z" })] })).toEqual(["answered"]);
    expect(codes({}, { twins: 3 })).toEqual(["twin"]);
    expect(codes({ written_at: "2026-11-01T10:00:00Z" })).toEqual(["old"]);
    expect(codes({ brand: "Meowly" }, { terms: [term({ id: "t", kind: "exclusivity", rivals: ["Meowly"] })] })).toEqual(["exclusive"]);
  });
});

describe("a pitch nobody has logged yet", () => {
  const c = (o: Partial<CheckInput> = {}) => outreachCheck({ today, tz: "America/Vancouver", brand: "Northwind", creator: { id: "a", name: "Ana Reyes", active: true }, terms: [], tracker: [], drafts: [], addresses: [], threads: [{ ...thread({ thread_id: "t1", last_outbound_at: "2027-01-05T20:00:00Z", url: "u" }), ownerName: "Kim", creatorName: "Ana Reyes" }], ...o });
  it("counts from the inbox", () => {
    expect(c()).toEqual({ level: "stop", lines: [{ level: "stop", code: "pitched", text: "Ana was pitched to them on Jan 5 by Kim.", url: "u" }] });
    expect(c({ creator: { id: "b", name: "Ben Okoro", active: true } }).lines[0]).toMatchObject({ level: "look", code: "pitched_other", text: "Kim for Ana Reyes wrote to them on Jan 5. Use a different person there." });
    // 7 pm on the 5th in Vancouver is already the 6th in London
    expect(c({ threads: [{ ...thread({ thread_id: "t1", last_outbound_at: "2027-01-06T03:00:00Z" }), ownerName: "Kim", creatorName: "Ana Reyes" }] }).lines[0].code).toBe("pitched");
    expect(c({ threads: [{ ...thread({ thread_id: "t1", last_outbound_at: "2027-01-06T17:00:00Z" }), ownerName: "Kim", creatorName: "Ana Reyes" }] }).lines[0].code).toBe("today");
  });
});

describe("what they asked", () => {
  it("finds the question or the request, in their words", () => {
    expect(askIn("Hi Kim,\n\nHope you had a lovely break! Could you share Ana's rate for two Reels? We'd love to lock this in.\n\nBest,\nMaya")).toBe("Could you share Ana's rate for two Reels?");
    expect(askIn("Hi Kim,\nPlease send the signed agreement by Friday.\nThanks")).toBe("Please send the signed agreement by Friday.");
    expect(askIn("Following up on the draft below, we still need the ad code.")).toBe("Following up on the draft below, we still need the ad code.");
    // plain-text mail breaks its lines around 75 characters, in the middle of a sentence
    expect(askIn("Hi Kim,\n\nThanks so much for this! Would it be possible to also link the brand's\nofficial account?\n\nBest,\nMaya")).toBe("Would it be possible to also link the brand's official account?");
  });
  it("leaves thank-yous, sign-offs, old quoted questions and auto-replies alone", () => {
    expect(askIn("Thank you so much! Let me know if you have any questions.")).toBeNull();
    expect(askIn("Sounds good, thanks Kim!")).toBeNull();
    expect(askIn("Received with thanks!\n\nKind regards,\nMaya\nNorthwind Ltd\nFor all deliveries, please confirm with our team before sending.")).toBeNull();
    expect(askIn("Perfect, thank you.\n\nOn Mon, Jan 4, 2027 at 9:00 AM Kim <kim@house.test> wrote:\n> Could you confirm the date?")).toBeNull();
    expect(askIn("I am currently out of the office. Can you contact Jo instead?")).toBeNull();
  });
  it("puts an unanswered question on the list, and only a real conversation", () => {
    const t = thread({ thread_id: "t1", last_inbound_at: "2027-01-04T10:00:00Z", last_outbound_at: "2027-01-02T10:00:00Z", ask: "Could you share Ana's rate?" });
    const [p] = replyPlays({ ...base, threads: [t], deals: [] }, today);
    expect(p).toMatchObject({ kind: "recover", owner_id: "m1", title: "Answer Northwind about Ana", why: 'Waiting since Jan 4: "Could you share Ana\'s rate?"', due_on: today, amount: null, amount_basis: "none" });
    expect(replyPlays({ ...base, threads: [{ ...t, ask: null }], deals: [] }, today)).toHaveLength(0);
    expect(replyPlays({ ...base, threads: [{ ...t, last_outbound_at: null }], deals: [] }, today)).toHaveLength(0);
    expect(replyPlays({ ...base, threads: [{ ...t, last_outbound_at: "2027-01-05T10:00:00Z" }], deals: [] }, today)).toHaveLength(0);
    expect(replyPlays({ ...base, threads: [{ ...t, roster_creator_id: "x" }], deals: [] }, today)).toHaveLength(0);
  });
  it("doesn't call a teammate's conversation unanswered when we can't see their side of it", () => {
    const t = thread({ thread_id: "t1", owner_id: "m2", project_id: "d1", last_inbound_at: "2027-01-04T10:00:00Z", ask: "Could we mention the name sooner?" }); const deals = [deal({ id: "d1", brand: "Northwind", stage: "production" })];
    const mailbox = { id: "m1", name: "Mo" };
    expect(replyPlays({ ...base, threads: [t], deals, mailbox }, today)).toHaveLength(0);
    expect(replyPlays({ ...base, threads: [{ ...t, owner_id: "m1" }], deals, mailbox }, today)).toHaveLength(1);
    expect(replyPlays({ ...base, threads: [{ ...t, last_outbound_at: "2027-01-02T10:00:00Z" }], deals, mailbox }, today)[0].gaps).toEqual(["Whether it's been answered: only replies that copy Mo show up here"]);
  });
  it("leaves out a request with its own date, until that date is close", () => {
    const t = thread({ thread_id: "t1", last_inbound_at: "2027-01-04T10:00:00Z", last_outbound_at: "2027-01-02T10:00:00Z", ask: "Please send her video in for approval by January 20th at the latest." });
    expect(replyPlays({ ...base, threads: [t], deals: [] }, today)).toHaveLength(0);
    expect(replyPlays({ ...base, threads: [{ ...t, last_inbound_at: "2027-01-13T10:00:00Z" }], deals: [] }, "2027-01-15")).toHaveLength(1);
    expect(replyPlays({ ...base, threads: [{ ...t, ask: "Could you confirm by January 20th?" }], deals: [] }, today)).toHaveLength(1);
  });
});

describe("renewals", () => {
  it("opens one line per brand before paid use ends, with the price already agreed", () => {
    const terms = [
      term({ id: "u1", kind: "usage", brand: "Northwind", what: "Paid ads on the first video", ends_on: "2027-01-24", source_url: "s" }), term({ id: "u2", kind: "usage", brand: "Northwind", what: "Paid ads on the second video", ends_on: "2027-02-07" }),
      term({ id: "o1", kind: "option", brand: "Northwind", what: "30 more days", price: 1000 }), term({ id: "d1", kind: "usage", brand: "Draftco", ends_on: "2027-01-20", basis: "draft" }), term({ id: "far", kind: "usage", brand: "Later", ends_on: "2027-06-01" }),
    ];
    const [p, ...rest] = termPlays({ ...base, terms, deals: [deal({ id: "1", brand: "Northwind", owner_id: "m2" })] }, today);
    expect(rest).toHaveLength(0);
    expect(p).toMatchObject({ kind: "renew", owner_id: "m2", title: "Offer Northwind more time with Ana's video", amount: 1000, amount_basis: "contract_price", due_on: "2027-01-12" });
    expect(p.facts).toHaveLength(3);
  });
  it("asks about ads once the window has closed, and starts the next year early", () => {
    const [p] = termPlays({ ...base, deals: [], terms: [term({ id: "u", kind: "usage", brand: "Northwind", ends_on: "2026-12-20" })] }, today);
    expect(p.title).toBe("Ask Northwind if Ana's ads are still running"); expect(p.due_on).toBe(today); expect(p.amount_basis).toBe("none");
    const [c] = termPlays({ ...base, deals: [], terms: [term({ id: "c", kind: "contract", brand: "Northwind", ends_on: "2027-03-31", price: 12000 })] }, today);
    expect(c).toMatchObject({ title: "Open the next year with Northwind for Ana", due_on: "2027-01-15", amount: 12000, amount_basis: "last_paid" });
  });
  it("goes back to payers that went quiet: this time last year first, live ones and small ones left out", () => {
    const deals = [
      deal({ id: "1", brand: "Northwind", live_at: "2026-02-01", rate: 4000 }), deal({ id: "2", brand: "Harbor", live_at: "2026-08-01", rate: 9000 }), deal({ id: "3", brand: "Tiny", live_at: "2026-08-01", rate: 300 }),
      deal({ id: "4", brand: "Busy", live_at: "2026-08-01", rate: 8000 }), deal({ id: "5", brand: "Busy", stage: "negotiating", last_activity_at: "2026-12-20T00:00:00Z" }), deal({ id: "6", brand: "Fresh", live_at: "2026-12-20" }), deal({ id: "7", brand: "Seasonal", live_at: "2026-07-01", rate: 2000 }),
      deal({ id: "8", brand: "Ghost", live_at: "2026-07-01", roster_creator_id: "x" }),
    ];
    const ps = comebackPlays({ ...base, deals, threads: [], seasons: [{ brand: "Seasonal", next90: 9, year: 20 }] }, today);
    expect(ps.map((p) => p.brand)).toEqual(["Northwind", "Seasonal", "Harbor"]);
    // a talk nobody has touched since spring isn't a talk any more
    expect(comebackPlays({ ...base, deals: [deals[3], deal({ id: "5", brand: "Busy", stage: "negotiating", last_activity_at: "2026-09-01T00:00:00Z" })], threads: [] }, today).map((p) => p.brand)).toEqual(["Busy"]);
    expect(ps[0].why).toContain("They booked Ana in February 2026, so now is when to ask"); expect(ps[1].why).toContain("9 of their 20 paid creator posts"); expect(ps[2]).toMatchObject({ amount: 9000, amount_basis: "last_paid" });
    expect(comebackPlays({ ...base, deals, threads: [thread({ thread_id: "t", brand: "Harbor", last_outbound_at: "2026-12-20T00:00:00Z" })] }, today).map((p) => p.brand)).toEqual(["Northwind", "Seasonal"]);
    // a teammate's email from their own mailbox is on the outreach log, and that counts as a recent one too
    expect(comebackPlays({ ...base, deals, threads: [], tracker: [row({ brand_key: "harbor", date_sent: "2026-12-20" })] }, today).map((p) => p.brand)).toEqual(["Northwind", "Seasonal"]);
    // the amount is their last real job, not the small add-on that came after it
    expect(comebackPlays({ ...base, deals: [deal({ id: "1", brand: "Northwind", live_at: "2026-02-01", rate: 4000 }), deal({ id: "2", brand: "Northwind usage", live_at: "2026-04-01", rate: 500 })], threads: [], mailSince: "2026-11-20" }, today)[0]).toMatchObject({ amount: 4000 });
    // two waves are one brand
    expect(comebackPlays({ ...base, deals: [deal({ id: "1", brand: "Northwind Wave #1", live_at: "2026-04-01" }), deal({ id: "2", brand: "Northwind Wave #2", live_at: "2026-06-01" })], threads: [] }, today).map((p) => [p.title, p.why])).toEqual([["Go back to Northwind about Ana", "They booked Ana 2 times, the last in June 2026."]]);
    expect(comebackPlays({ ...base, deals: [deal({ id: "1", brand: "Harbor", live_at: "2026-08-01" })], threads: [], mailSince: "2026-11-20" }, today)[0].why).toBe("They booked Ana once, in August 2026. No emails on record since at least Nov 20, 2026.");
  });
});

describe("who to write to", () => {
  it("offers the last address on the outreach log that still works", () => {
    const log = [row({ brand_key: "northwind", date_sent: "2026-03-01", contact_email: "old@northwind.test" }), row({ brand_key: "northwind", date_sent: "2026-05-01", contact_email: "gone@northwind.test" }), row({ brand_key: "harbor", date_sent: "2026-06-01", contact_email: "x@harbor.test" })];
    expect(logContact(log, "Northwind Wave #2", new Set())).toEqual({ email: "gone@northwind.test", at: "2026-05-01" });
    expect(logContact(log, "Northwind", new Set(["gone@northwind.test"]))).toEqual({ email: "old@northwind.test", at: "2026-03-01" });
    expect(logContact(log, "Oakline", new Set())).toBeNull();
  });
});

describe("a second creator, a new brand, a bigger agreement", () => {
  const paid = [deal({ id: "1", brand: "Northwind", live_at: "2026-10-01", contact_email: "maya@northwind.test" })];
  const fits = [{ brand: "Northwind", roster_creator_id: "b", n: 3, proof: [{ handle: "someone", url: "u", at: "2026-11-01" }] }];
  it("introduces someone new only with proof, and never someone they've already met", () => {
    const [p] = expandPlays({ ...base, deals: paid, threads: [], fits, terms: [], tracker: [] }, today);
    expect(p).toMatchObject({ kind: "expand", owner_id: "m1", roster_creator_id: "b", title: "Introduce Ben to Northwind", amount: null, amount_basis: "none", contact_email: "maya@northwind.test" });
    expect(expandPlays({ ...base, deals: paid, threads: [thread({ thread_id: "t", roster_creator_id: "b" })], fits, terms: [], tracker: [] }, today)).toHaveLength(0);
    expect(expandPlays({ ...base, deals: paid, threads: [], fits, terms: [term({ id: "t", kind: "exclusivity", roster_creator_id: "b", rivals: ["Northwind"] })], tracker: [] }, today)).toHaveLength(0);
  });
  const sp = (o: Partial<Spender> & { brand: string }): Spender => ({ roster_creator_id: "a", website: null, category: "Home", creators: 3, bookings: 4, last_at: "2026-12-20T00:00:00Z", proof: [{ handle: "peer", followers: 120000, url: "u", at: "2026-12-20T00:00:00Z" }], ...o });
  it("finds brands paying creators like ours, skipping known, pitched, excluded and closed ones", () => {
    const run = (o: any = {}) => acquirePlays({ ...base, spenders: [sp({ brand: "Oakline" })], deals: [], threads: [], terms: [], tracker: [], ...o }, today);
    expect(run()[0]).toMatchObject({ kind: "acquire", owner_id: "m1", title: "Pitch Oakline for Ana", amount: null });
    expect(run({ tracker: [row({ brand_key: "oakline", date_sent: "2026-12-01" })] })).toHaveLength(0);
    expect(run({ tracker: [row({ tab: "exclude", brand_key: "oakline", sent_by: "EXCLUDE" })] })).toHaveLength(0);
    expect(run({ tracker: [row({ tab: "exclude", brand_key: "oakline", sent_by: "FAIR GAME" })] })).toHaveLength(1);
    expect(run({ threads: [thread({ thread_id: "t", brand: "Oakline" })] })).toHaveLength(0);
    expect(run({ terms: [term({ id: "t", kind: "exclusivity", keywords: ["home"] })] })).toHaveLength(0);
    expect(run({ spenders: [sp({ brand: "Once", creators: 1, bookings: 1 })] })).toHaveLength(0);
    expect(run({ spenders: [sp({ brand: "Aa One" }), sp({ brand: "Bb Two" }), sp({ brand: "Cc Three" })] })).toHaveLength(2);
    // one that's already on the list keeps its place when a stronger one turns up
    expect(run({ perCreator: 1, open: new Set(["acquire:aaone:a"]), spenders: [sp({ brand: "Bb Two", creators: 9 }), sp({ brand: "Aa One" })] }).map((p) => p.brand)).toEqual(["Aa One"]);
    expect(run({ spenders: [sp({ brand: "Oakline" }), sp({ brand: "Oakline", roster_creator_id: "b" })] })).toHaveLength(1);
  });
  it("turns repeat one-offs into one agreement without naming a price", () => {
    const deals = [deal({ id: "1", brand: "Northwind", live_at: "2026-12-01", rate: 3000 }), deal({ id: "2", brand: "Northwind", live_at: "2026-09-01", rate: 2500 }), deal({ id: "3", brand: "Harbor", live_at: "2026-12-01" })];
    const [p, ...rest] = growPlays({ ...base, deals, terms: [], rebooks: [] }, today);
    expect(rest).toHaveLength(0); expect(p).toMatchObject({ kind: "grow", brand: "Northwind", amount: 5500, amount_basis: "last_paid" });
    expect(growPlays({ ...base, deals, terms: [term({ id: "c", kind: "contract", brand: "Northwind", ends_on: "2027-03-31" })], rebooks: [] }, today)).toHaveLength(0);
    expect(growPlays({ ...base, deals: [deals[0], deal({ id: "2", brand: "Northwind 60 days extension ad usage", live_at: "2026-12-20", rate: 900 })], terms: [], rebooks: [] }, today)).toHaveLength(0);
    // not while the next one is already being talked about, however the tracker spells them
    expect(growPlays({ ...base, deals: [...deals, deal({ id: "4", brand: "Northwynd", stage: "negotiating" })], terms: [], rebooks: [] }, today)).toHaveLength(0);
    const live = [deal({ id: "9", brand: "Oakline", stage: "negotiating", rate: 4000, last_activity_at: "2027-01-02T00:00:00Z" })];
    expect(growPlays({ ...base, deals: live, terms: [], rebooks: [{ brand: "Oakline", creators: 10, rebooked: 5 }] }, today)[0]).toMatchObject({ dedupe_key: "series:9", amount: 4000, amount_basis: "asked" });
    expect(growPlays({ ...base, deals: live, terms: [], rebooks: [{ brand: "Oakline", creators: 10, rebooked: 1 }] }, today)).toHaveLength(0);
  });
});

describe("following a line through", () => {
  const at = "2027-01-04T18:00:00Z";
  it("waits once we've written, comes back when they answer or go quiet, twice at most", () => {
    expect(playFlow({ status: "open", status_at: at, follow_ups: 0 }, { last_inbound_at: null, last_outbound_at: "2027-01-05T10:00:00Z" }, today)).toMatchObject({ status: "waiting", moved: "sent" });
    expect(playFlow({ status: "open", status_at: at, follow_ups: 0 }, { last_inbound_at: "2027-01-05T12:00:00Z", last_outbound_at: "2027-01-05T10:00:00Z" }, today)).toBeNull();
    expect(playFlow({ status: "waiting", status_at: at, follow_ups: 1 }, { last_inbound_at: "2027-01-05T12:00:00Z", last_outbound_at: at }, today)).toMatchObject({ status: "open", moved: "answered", follow_ups: 0 });
    expect(playFlow({ status: "waiting", status_at: at, follow_ups: 0 }, null, today)).toBeNull();
    expect(playFlow({ status: "waiting", status_at: at, follow_ups: 0 }, null, "2027-01-11")).toMatchObject({ status: "open", moved: "quiet", follow_ups: 1 });
    expect(playFlow({ status: "waiting", status_at: at, follow_ups: 2 }, null, "2027-02-11")).toBeNull();
    // someone picked the day to follow up
    expect(playFlow({ status: "waiting", status_at: at, follow_ups: 0, due_on: "2027-01-20" }, null, "2027-01-19")).toBeNull();
    expect(playFlow({ status: "waiting", status_at: at, follow_ups: 0, due_on: "2027-01-20" }, null, "2027-01-20")).toMatchObject({ status: "open", moved: "quiet" });
  });
  it("counts a win only when the contract was signed after the line was opened", () => {
    const p = { roster_creator_id: "a", brand: "Northwind", project_id: null, created_at: "2027-01-01T00:00:00Z" };
    expect(wonBy(p, [deal({ id: "1", brand: "Northwind", booked_at: "2027-01-05T00:00:00Z", stage: "booked" })])?.id).toBe("1");
    expect(wonBy(p, [deal({ id: "1", brand: "Northwind", booked_at: "2026-12-05T00:00:00Z", stage: "booked" })])).toBeNull();
    expect(wonBy(p, [deal({ id: "2", brand: "Northwind", booked_month: "2027-01-01", stage: "booked", created_at: "2027-01-04T00:00:00Z" })])?.id).toBe("2");
    expect(wonBy(p, [deal({ id: "2", brand: "Northwind", stage: "negotiating", created_at: "2027-01-04T00:00:00Z" })])).toBeNull();
    // the old contract being filed late isn't a renewal
    expect(wonBy({ ...p, kind: "renew", project_id: "1" }, [deal({ id: "1", brand: "Northwind", booked_at: "2027-01-05T00:00:00Z" })])).toBeNull();
    expect(wonBy({ ...p, kind: "renew", project_id: "1" }, [deal({ id: "3", brand: "Northwind", booked_at: "2027-01-05T00:00:00Z", stage: "booked" })])?.id).toBe("3");
    expect(wonBy(p, [deal({ id: "1", brand: "Northwind", booked_at: "2027-01-05T00:00:00Z", stage: "booked", roster_creator_id: "b" })])).toBeNull();
  });
});

describe("the inbox's copy of a tracker deal", () => {
  const t = (o: Partial<TwinDeal> & { id: string }): TwinDeal => ({ roster_creator_id: "a", brand: "Northwind", stage: "negotiating", rate: 5000, currency: "USD", thread_id: null, accepted_at: null, booked_at: null, live_at: null, invoice_sent_at: null, tracked: false, fromInbox: true, created_at: "2026-12-10T00:00:00Z", ...o });
  it("pairs them by thread or by money, and leaves two separate jobs alone", () => {
    const kept = t({ id: "k", stage: "booked", tracked: true, fromInbox: false, created_at: "2026-12-14T00:00:00Z" });
    expect(inboxTwins([t({ id: "d", thread_id: "x" }), { ...kept, thread_id: "x", rate: 9000 }])).toEqual([{ dup: "d", keep: "k", why: "thread" }]);
    expect(inboxTwins([t({ id: "d" }), kept])).toEqual([{ dup: "d", keep: "k", why: "amount" }]);
    expect(inboxTwins([t({ id: "d" }), { ...kept, rate: 8000 }])).toEqual([]);
    expect(inboxTwins([t({ id: "d" }), { ...kept, live_at: "2026-11-01" }])).toEqual([]);
    expect(inboxTwins([t({ id: "d" }), kept, { ...kept, id: "k2" }])).toEqual([]);
    expect(inboxTwins([t({ id: "d", roster_creator_id: "b" }), kept])).toEqual([]);
  });
});

describe("records that disagree", () => {
  const r = (o: Partial<BookRow> & { id: string }): BookRow => ({ roster_creator_id: "a", owner_id: "m1", brand: "Northwind", stage: "negotiating", rate: 5000, currency: "USD", thread_id: null, accepted_at: null, booked_at: null, live_at: null, invoice_sent_at: null, tracked: false, fromInbox: true, created_at: "2026-12-10T00:00:00Z", ...o });
  const run = (deals: BookRow[], terms: Term[] = []) => bookChecks({ deals, terms, creators, ownerFallback: "m1" }, today).map((x) => x.key);
  it("points at doubles, halves, wrong creators, early invoices and wrong amounts, one note per deal", () => {
    expect(run([r({ id: "1" }), r({ id: "2", tracked: true, fromInbox: false, stage: "live", rate: 5500 })])).toEqual(["twin:1"]);
    expect(run([r({ id: "1", tracked: true, stage: "invoiced", rate: 2500 }), r({ id: "2", tracked: true, stage: "invoiced" })])).toEqual(["half:1"]);
    expect(run([r({ id: "1", thread: { creator: "b", brand: "Northwind" } })])).toEqual(["creator:1"]);
    expect(run([r({ id: "1", thread: { creator: "a", brand: "Harbor" } })])).toEqual(["thread:1"]);
    expect(run([r({ id: "1", roster_creator_id: "x" })])).toEqual(["left:1"]);
    expect(run([r({ id: "1", tracked: true, stage: "invoiced", accepted_at: "2026-12-10T00:00:00Z", invoice_sent_at: "2026-11-23" })])).toEqual(["early:1"]);
    expect(run([r({ id: "1", tracked: true, stage: "live" })], [term({ id: "t", kind: "contract", brand: "Northwind", price: 6000 })])).toEqual(["amount:1"]);
  });
  it("says nothing when they agree", () => {
    expect(run([r({ id: "1", thread: { creator: "a", brand: "Northwind" } })], [term({ id: "t", kind: "contract", brand: "Northwind", price: 5000 })])).toEqual([]);
    expect(run([r({ id: "1", offBooks: true }), r({ id: "2", tracked: true, stage: "live" })])).toEqual([]);
    // $1,000 a month, or two different halves, still adds up to the agreement
    expect(run([r({ id: "1", tracked: true, stage: "live", rate: 1000 })], [term({ id: "t", kind: "contract", brand: "Northwind", price: 12000 })])).toEqual([]);
    expect(run([r({ id: "1", tracked: true, stage: "live", rate: 7000 }), r({ id: "2", tracked: true, stage: "live", rate: 5000 })], [term({ id: "t", kind: "contract", brand: "Northwind", price: 12000 })])).toEqual([]);
    expect(run([r({ id: "1" }), r({ id: "2", tracked: true, stage: "live", created_at: "2026-06-01T00:00:00Z" })])).toEqual([]);
    // last month's job, already invoiced when this one came in
    expect(run([r({ id: "1", created_at: "2026-12-11T00:00:00Z" }), r({ id: "2", tracked: true, stage: "invoiced", invoice_sent_at: "2026-12-04", rate: 9000 })])).toEqual([]);
  });
});
