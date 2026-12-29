import { describe, it, expect } from "vitest";
import {
  dealStage, offBooks, ledgerStage, brandCore, brandSimilarity, parseMoney, parseNetTerms, parseSheetDate, monthsIn, monthNear, matchCreator,
  parseBookings, parseLedger, facetScore, brandLoose, linkRows, esignSignal, isEsignSender, isDealPaperwork, isContractFile, contractSigned, brandInText, dealForContract, contractCandidates, mergeFromSource, unquote, parseOffer, acceptanceSignal, parseWise, settledBy, parseIcs,
  occurrences, weekStart, eventEffect, dealForEvent, parseProjectTracker, localDate, findCreators, subjectBrand, cleanSubject, isOfferSubject, postsOwed, computeNudges, parseInviteSubject, monthStart, shortName,
  type RosterLite, type NudgeDeal,
} from "./crm";

// Shapes below copy how the three trackers and the inbox are actually written (banners, typos, "1500 + HST",
// split payments, Wise wording); the brands and amounts are made up.
const roster: RosterLite[] = [
  { id: "ay", name: "Andy Yen", handle: "andyyyen", aliases: ["Andy"], emails: ["andy@house.test"] },
  { id: "ca", name: "CafeAndy", handle: "cafeandy_", aliases: ["Cafe Andy"], emails: ["cafeandy@house.test"] },
  { id: "ab", name: "Ainsley Bo", handle: "okay.ainsley", aliases: ["Ainsley"], emails: ["ainsley@house.test"] },
  { id: "jm", name: "Jimmy", handle: "jimmyeverydayy", aliases: ["Jimmy Everyday"] },
  { id: "jd", name: "Jimmy Drives", handle: "j1mmydrives", aliases: ["James", "JimmyDrives"] },
  { id: "tf", name: "Tiffany", handle: "tiffanylinchen", aliases: ["Tiffany Lin"], emails: ["tiffany@house.test"] },
  { id: "tm", name: "Tiana Michele", handle: "bytianamichele", aliases: ["Tiana"], emails: ["tiana@house.test"] },
  { id: "cc", name: "Cafe by Chris", handle: "cafebychris", aliases: ["Chris", "CafeByChris"] },
];

describe("what the team calls a creator", () => {
  it("prefers the real name over the channel's", () => {
    expect(["Ana Reyes", "Speedy Drives (Milo)", "Kitchen by Rosa", "MiloGoesLive", "ABC Tech", "CafeRosa", "", null].map(shortName)).toEqual(["Ana", "Milo", "Rosa", "Milo", "ABC Tech", "CafeRosa", "", ""]);
  });
});

describe("stages", () => {
  it("takes the furthest signal", () => {
    expect(dealStage({ status: "negotiating" })).toBe("negotiating");
    expect(dealStage({ status: "confirmed" })).toBe("booked");
    expect(dealStage({ status: "in_production" })).toBe("production");
    expect(dealStage({ status: "in_production", live_at: "2026-12-01" })).toBe("live");
    expect(dealStage({ status: "delivered", ledger_status: "Invoiced" })).toBe("invoiced");
    expect(dealStage({ status: "confirmed", ledger_status: "Overdue" })).toBe("invoiced");
    expect(dealStage({ status: "invoiced", brand_paid_at: "2026-12-01" })).toBe("paid");
    expect(dealStage({ status: "in_production", ledger_status: "Paid to Creator" })).toBe("paid_out");
    expect(dealStage({ status: "paid" })).toBe("paid_out");
  });
  it("lost and cancelled", () => {
    expect(dealStage({ status: "lost" })).toBe("lost");
    expect(dealStage({ status: "cancelled" })).toBe("lost");
    expect(dealStage({ status: "cancelled", ledger_status: "Paid to Creator" })).toBe("paid_out");
    expect(ledgerStage("Cancelled")).toBe("lost");
    expect(ledgerStage("")).toBeNull();
    expect(ledgerStage("Paid")).toBe("paid");
  });
  it("a deal taken off the board stays off, whatever its tracker rows say next", () => {
    expect(dealStage({ status: "lost", lost_reason: "Removed", ledger_status: "Paid to Creator" })).toBe("lost");
    expect(dealStage({ status: "paid", lost_reason: "Merged", paid_at: "2026-12-01" })).toBe("lost");
    expect(dealStage({ status: "invoiced", lost_reason: "Creator passed" })).toBe("invoiced");
    expect(offBooks({ lost_reason: "removed" })).toBe(true);
    expect(offBooks({ lost_reason: null })).toBe(false);
  });
});

describe("brands", () => {
  it("pulls the brand out of a tracker cell", () => {
    expect(brandCore("50% - Starbucks")).toBe("Starbucks");
    expect(brandCore("Purina  (Fancy Feast)")).toBe("Purina");
    expect(brandCore("La Roche-Posay - Skin Moisture Barrier Recovery")).toBe("La Roche-Posay");
    expect(brandCore("La Roche-Posay- Glass Skin, Overnight")).toBe("La Roche-Posay");
    expect(brandCore("Knix ($16000)")).toBe("Knix");
    expect(brandCore("Brooklinen 15 days usage")).toBe("Brooklinen");
    expect(brandCore("Stream (syndication to Tiktok)")).toBe("Stream");
    expect(brandCore("Altra 50% Diplo")).toBe("Altra");
    expect(brandCore("Cometeer 10% Ad Spend - July")).toBe("Cometeer");
    expect(brandCore("eero x Palm Tree Music Festival")).toBe("eero");
    expect(brandCore("Breville???")).toBe("Breville");
    expect(brandCore("Dr. Martens")).toBe("Dr. Martens");
  });
  it("matches typos and suffixes, not other brands", () => {
    expect(brandSimilarity("La Roshe Posay", "La Roche-Posay - Skin Moisture")).toBeGreaterThanOrEqual(0.7);
    expect(brandSimilarity("Febreeze", "Febreze Small Spaces")).toBeGreaterThanOrEqual(0.7);
    expect(brandSimilarity("Buffalo", "Buffalo Jeans")).toBeGreaterThanOrEqual(0.7);
    expect(brandSimilarity("Roam", "Roam Water")).toBeGreaterThanOrEqual(0.7);
    expect(brandSimilarity("J CREW", "J.Crew")).toBe(1);
    expect(brandSimilarity("Kroger (Online Deal Days)", "Kroger")).toBe(1);
    expect(brandSimilarity("American Eagle", "American Express")).toBe(0);
    expect(brandSimilarity("Dr. Martens", "Dr. Althea")).toBe(0);
    expect(brandSimilarity("GU", "UGG")).toBe(0);
    expect(brandSimilarity("Hatch", "Matcha.com")).toBe(0);
    expect(brandSimilarity("Klook", "Knix")).toBe(0);
  });
});

describe("cells", () => {
  it("money, terms, dates", () => {
    expect(parseMoney("$9,831.00")).toBe(9831);
    expect(parseMoney("1500 + HST")).toBe(1500);
    expect(parseMoney("#VALUE!")).toBeNull();
    expect(parseMoney("")).toBeNull();
    expect(parseNetTerms("NET 60")).toBe(60);
    expect(parseNetTerms("Net 45")).toBe(45);
    expect(parseNetTerms("")).toBeNull();
    expect(parseSheetDate("2/11/2026")).toBe("2026-02-11");
    expect(parseSheetDate("1/7/2027")).toBe("2027-01-07");
    expect(parseSheetDate("tbd")).toBeNull();
  });
  it("months", () => {
    expect(monthsIn("Oct and Nov")).toEqual([10, 11]);
    expect(monthsIn("December - Feb")).toEqual([12, 1, 2]);
    expect(monthsIn("August - December")).toEqual([8, 9, 10, 11, 12]);
    expect(monthsIn("Mid-Sept")).toEqual([9]);
    expect(monthsIn("May 29th")).toEqual([5]);
    expect(monthsIn("January ")).toEqual([1]);
    expect(monthNear(3, "2026-11-01", 3)).toBe("2027-03-01");      // booked in November for March
    expect(monthNear(12, "2026-12-01", 3)).toBe("2026-12-01");
    expect(monthNear(12, "2026-02-11", 8)).toBe("2025-12-01");     // December work paid in February
    expect(monthNear(11, "2027-01-07", 8)).toBe("2026-11-01");
  });
});

describe("roster names", () => {
  it("first names, aliases, and the two Jimmys", () => {
    expect(matchCreator("Andy", roster)?.id).toBe("ay");
    expect(matchCreator("Cafe Andy", roster)?.id).toBe("ca");
    expect(matchCreator("Ainsley ", roster)?.id).toBe("ab");
    expect(matchCreator("Jimmy", roster)?.id).toBe("jm");
    expect(matchCreator("James", roster)?.id).toBe("jd");
    expect(matchCreator("Chris", roster)?.id).toBe("cc");
    expect(matchCreator("Tiana, Andy etc.", roster)).toBeNull();
    expect(matchCreator("Nobody", roster)).toBeNull();
  });
});

describe("Brand Deal Tracker", () => {
  const rows = [
    ["Creator", "Brand", "Rate", "Month", "Expected Income", "", "", "", "Expected Earnings", "", "Expected Earnings (CAD)"],
    ["Jimmy ", "Old Deal", "$5,250", "May 29th", "June 29th", "", "", "", "$787.50", "USD"],
    ["November Bookings"],
    ["Jimmy", "Wipes Co", "$5,000", "November", "", "", "", "", "$1,000.00", "USD"],
    ["Tiana", "Photo App", "$16,500", "March", "", "", "", "", "$3,300.00", "USD"],
    ["December Bookings", "Angela (46.2%) ($37.5k)"],
    ["Tiffany", "Card Shop", "$6,000", "December", "", "", "", "", "$1,200.00", "USD"],
    ["Andy", "Card Co", "$30,000", "December - Feb", "", "", "", "", "$6,000.00", "USD"],
    ["Ainsley", "Shoes", "1500 + HST", "December", "", "", "", "", "", "CAD"],
    [], [],
    ["Lizzie ", "A prospect"],
    ["", "", "$1,541,507"],
    ["Tiana", "Stray Row", "$4,500", "May", "June", "", "", "", "$900.00", "USD"],
  ];
  const out = parseBookings(rows, "2026-12-04");
  it("reads only rows under a banner, with the right years", () => {
    expect(out.map((r) => r.brand)).toEqual(["Wipes Co", "Photo App", "Card Shop", "Card Co", "Shoes"]);
    expect(out[0].bookedMonth).toBe("2026-11-01");
    expect(out[1].projectMonth).toBe("2027-03-01");
    expect(out[2]).toMatchObject({ creatorName: "Tiffany", rate: 6000, bookedMonth: "2026-12-01", projectMonth: "2026-12-01", commission: 1200, currency: "USD" });
    expect(out[3].projectMonth).toBe("2026-12-01");
    expect(out[4]).toMatchObject({ rate: 1500, currency: "CAD" });
  });
  it("counts years back across a new year", () => {
    const r = parseBookings([["November Bookings"], ["Andy", "A", "$1", "November"], ["December Bookings"], ["Andy", "B", "$1", "December"], ["January Bookings"], ["Andy", "C", "$1", "January"]], "2027-01-20");
    expect(r.map((x) => x.bookedMonth)).toEqual(["2026-11-01", "2026-12-01", "2027-01-01"]);
  });
  it("gives repeated rows their own keys", () => {
    const r = parseBookings([["October Bookings"], ["Andy", "Tea", "$1,250", "October"], ["Andy", "Tea", "$1,250", "October"]], "2026-12-04");
    expect(new Set(r.map((x) => x.key)).size).toBe(2);
  });
});

describe("Invoice + Payment Tracker", () => {
  const rows = [
    ["Brand", "Creator", "Month", "Rate", "CAD or USD", "Status", "Net", "Expected Payment", "Actual Payment Date", "Sent Payment Summary", "Bank Paid To", "Creator Earnings", "Rootfor Earnings", "Notes"],
    ["Arc", "Ainsley", "December", "$700.00", "USD", "Paid to Creator", "Net 30", "2/11/2026", "2/11/2026", "TRUE", "Wise", "$560.00", "$140.00", "Payhawk"],
    ["Boots", "Ainsley", "September", "1500 + HST", "CAD", "Paid to Creator", "Net 45", "11/6/2026", "11/16/2026", "", "", "", "#VALUE!"],
    ["Skin Care", "Ainsley", "November", "$9,831.00", "CAD", "Invoiced", "Net 45", "1/7/2027", "", "FALSE", "", "", "$1,966.20"],
    ["Water", "Andy", "August", "$3,000.00", "USD", "Overdue", "Net 30", "9/26/2026"],
    ["50% - Coffee Chain", "Andy", "August", "$25,000.00", "USD", "Paid to Creator", "Net 30", "9/10/2026", "10/6/2026"],
    ["25% - Coffee Chain", "Andy", "August", "$12,500.00", "USD", "Paid to Creator", "Net 30", "9/30/2026", "10/6/2026"],
    [],
  ];
  const out = parseLedger(rows, 2026);
  it("reads columns by header and dates the months", () => {
    expect(out).toHaveLength(6);
    expect(out[0]).toMatchObject({ brand: "Arc", projectMonth: "2025-12-01", rate: 700, netTerms: 30, expectedPayment: "2026-02-11", actualPayment: "2026-02-11", creatorEarnings: 560, houseEarnings: 140 });
    expect(out[1]).toMatchObject({ rate: 1500, currency: "CAD", houseEarnings: null, projectMonth: "2026-09-01" });
    expect(out[2]).toMatchObject({ projectMonth: "2026-11-01", statusRaw: "Invoiced", actualPayment: null });
    expect(out[3]).toMatchObject({ statusRaw: "Overdue", expectedPayment: "2026-09-26" });
    expect(out[4].key).not.toBe(out[5].key);
  });
});

describe("linking tracker rows to deals", () => {
  it("monthly repeats pair month to month", () => {
    const deals = [{ id: "jan", brand: "Adobe", month: "2026-01-01", amount: 17500 }, { id: "feb", brand: "Adobe", month: "2026-02-01", amount: 17500 }];
    const m = linkRows([{ brand: "Adobe", month: "2026-02-01", amount: 17500 }, { brand: "Adobe", month: "2026-01-01", amount: 17500 }], deals);
    expect(m.get(0)).toBe("feb"); expect(m.get(1)).toBe("jan");
  });
  it("typos and deliverable suffixes link; other amounts don't", () => {
    expect(facetScore({ brand: "La Roshe Posay", month: "2026-11-01", amount: 8700 }, { brand: "La Roche-Posay - Skin Moisture Barrier Recovery", month: "2026-11-01", amount: 8700 })).toBeGreaterThanOrEqual(0.72);
    expect(facetScore({ brand: "Kroger", month: "2026-10-01", amount: 2500 }, { brand: "Kroger", month: "2026-10-01", amount: 18000 })).toBe(0);
    expect(facetScore({ brand: "Kroger", month: "2026-10-01", amount: 2500 }, { brand: "Kroger", month: "2026-12-01", amount: 2500 })).toBe(0);
    expect(facetScore({ brand: "Kroger (Online Deal Days)", month: "2026-10-01", amount: 2500 }, { brand: "Kroger", month: "2026-10-01", amount: null })).toBeGreaterThanOrEqual(0.72);
  });
  it("tax and split payments still count as the same deal", () => {
    expect(facetScore({ brand: "Herschel", month: "2026-09-01", amount: 3500 }, { brand: "Herschel", month: "2026-09-01", amount: 3955 })).toBeGreaterThanOrEqual(0.72);
    expect(facetScore({ brand: "50% - Starbucks", month: "2026-08-01", amount: 25000 }, { brand: "Starbucks", month: "2026-08-01", amount: 50000 })).toBeGreaterThanOrEqual(0.72);
  });
  it("each deal is taken once", () => {
    const m = linkRows([{ brand: "50% - Starbucks", month: "2026-08-01", amount: 25000 }, { brand: "25% - Starbucks", month: "2026-08-01", amount: 12500 }], [{ id: "sb", brand: "Starbucks", month: "2026-08-01", amount: 50000 }]);
    expect([...m.values()]).toEqual(["sb"]);
  });
  it("the same money written in the other currency is the same deal", () => {
    // booked in USD in one tracker, invoiced in CAD in the other
    expect(facetScore({ brand: "Herschel", month: "2026-09-01", amount: 2526, booked: "2026-09-01" }, { brand: "Herschel", month: "2026-09-01", amount: 3500 })).toBeGreaterThanOrEqual(0.72);
    expect(facetScore({ brand: "Hello Klean", month: "2026-07-01", amount: 1083, booked: "2026-07-01" }, { brand: "HelloKlean", month: "2026-07-01", amount: 1500 })).toBeGreaterThanOrEqual(0.72);
    expect(facetScore({ brand: "Uniqlo", month: "2026-12-01", amount: 2100 }, { brand: "Uniqlo", month: "2026-12-01", amount: 3000 })).toBeGreaterThanOrEqual(0.72);
    // but not when the brand is only a loose match, and not a different amount altogether
    expect(facetScore({ brand: "Poka Syrup", month: "2026-06-01", amount: 1800 }, { brand: "POCA", month: "2026-06-01", amount: 2500 })).toBe(0);
    expect(facetScore({ brand: "Quo", month: "2026-11-01", amount: 750 }, { brand: "Quo", month: "2026-10-01", amount: 4000 })).toBe(0);
  });
  it("loosely written brands link only when the money agrees exactly", () => {
    expect(facetScore({ brand: "Poka Syrup", month: "2026-06-01", amount: 2500, booked: "2026-06-01" }, { brand: "POCA", month: "2026-07-01", amount: 2500 })).toBeGreaterThanOrEqual(0.72);
    expect(facetScore({ brand: "NY State Dairy", month: "2026-06-01", amount: 1350, booked: "2026-06-01" }, { brand: "NYS Dairy", month: "2026-07-01", amount: 1350 })).toBeGreaterThanOrEqual(0.72);
    expect(facetScore({ brand: "Vivienne Sober Paris", month: "2026-09-01", amount: 6000, booked: "2026-09-01" }, { brand: "VSP", month: "2026-11-01", amount: 6000 })).toBeGreaterThanOrEqual(0.72);
    expect(brandLoose("Vivienne Sober Paris", "VSP")).toBeGreaterThanOrEqual(0.7);
    expect(brandLoose("Pure Earth", "Pura Vida")).toBe(0);
    expect(brandLoose("Saily", "Pacsun")).toBe(0);
    expect(brandLoose("SecretLabs", "LVLUP")).toBe(0);
    expect(facetScore({ brand: "Saily", month: "2026-09-01", amount: 800 }, { brand: "Pacsun", month: "2026-09-01", amount: 800 })).toBe(0);
    expect(facetScore({ brand: "Poka Syrup", month: "2026-06-01", amount: 2500 }, { brand: "Milk50", month: "2026-07-01", amount: 2500 })).toBe(0);
  });
  it("work that slipped later than booked still links; an earlier deal with the same brand doesn't", () => {
    const booking = { brand: "Ethos", month: "2026-10-01", amount: 9500, booked: "2026-10-01" };
    expect(facetScore(booking, { brand: "Ethos Life Insurance", month: "2026-12-01", amount: 9500 })).toBeGreaterThanOrEqual(0.72);
    expect(facetScore({ brand: "Ethos Life Insurance", month: "2026-12-01", amount: 9500 }, booking)).toBeGreaterThanOrEqual(0.72);
    expect(facetScore(booking, { brand: "Ethos Life Insurance", month: "2026-03-01", amount: 9500 })).toBe(0);
    // a repeat booking in December is not October's finished deal
    expect(facetScore({ brand: "Pure Earth", month: "2026-12-01", amount: 2000, booked: "2026-12-01" }, { brand: "PureEarth", month: "2026-10-01", amount: 2000 })).toBe(0);
    // slipped months need the money to agree: an unknown amount isn't enough, nor is an amount that only fits as a currency conversion
    expect(facetScore(booking, { brand: "Ethos Life Insurance", month: "2026-12-01", amount: null })).toBe(0);
    expect(facetScore({ brand: "WaterWipes", month: "2026-09-01", amount: 12000, booked: "2026-09-01" }, { brand: "WaterWipes", month: "2026-11-01", amount: 17000 })).toBe(0);
    // two plain tracker rows two months apart are still two deals
    expect(facetScore({ brand: "Kroger", month: "2026-10-01", amount: 2500 }, { brand: "Kroger", month: "2026-12-01", amount: 2500 })).toBe(0);
  });
  it("a booking with no project month goes by when it was booked", () => {
    const booking = { brand: "Rascals", month: null, amount: 14000, booked: "2026-12-01" };
    expect(facetScore(booking, { brand: "Rascals", month: "2027-01-01", amount: 14000 })).toBeGreaterThanOrEqual(0.72);
    expect(facetScore(booking, { brand: "Rascals", month: "2026-05-01", amount: 14000 })).toBe(0);
    expect(facetScore({ brand: "Rascals", month: null, amount: 14000 }, { brand: "Rascals", month: "2026-05-01", amount: 14000 })).toBeGreaterThanOrEqual(0.72);
  });
  it("a slipped match never beats the exact month when both are on offer", () => {
    const deals = [{ id: "dec", brand: "Ethos Life Insurance", month: "2026-12-01", amount: 9500 }, { id: "oct", brand: "Ethos Life Insurance", month: "2026-10-01", amount: 9500 }];
    const m = linkRows([{ brand: "Ethos", month: "2026-10-01", amount: 9500, booked: "2026-10-01" }], deals);
    expect(m.get(0)).toBe("oct");
  });
});

describe("three-way merge", () => {
  it("first read fills blanks and writes the rest", () => {
    expect(mergeFromSource(null, { brand: "Acme", brand_rate: 5000, net_terms: null }, { brand: "Acme Inc", brand_rate: null }, ["brand"])).toEqual({ brand_rate: 5000 });
  });
  it("only what changed on the sheet is written", () => {
    const prev = { brand_rate: 5000, due_at: "2026-12-10" };
    expect(mergeFromSource(prev, { brand_rate: 5000, due_at: "2026-12-14" }, { brand_rate: 6500, due_at: "2026-12-10" })).toEqual({ due_at: "2026-12-14" });
    expect(mergeFromSource(prev, { brand_rate: 5000, due_at: "2026-12-10" }, { brand_rate: 6500, due_at: "2026-12-01" })).toEqual({});
  });
  it("a cleared cell clears the value it had set, nothing else", () => {
    expect(mergeFromSource({ due_at: "2026-12-10" }, { due_at: null }, { due_at: "2026-12-10" })).toEqual({ due_at: null });
    expect(mergeFromSource({ due_at: "2026-12-10" }, { due_at: null }, { due_at: "2026-12-20" })).toEqual({});
  });
});

const OFFER = `Hi Tiffany!

Good news! Card Shop loved your concept and has offered
$6,000 USD for the below scope, bringing everything together into one video:

*Brand:* Card Shop
*Fee:* $6,000 USD Total

*Deliverables:*

   - 1 Instagram Reel, cross-posted to TikTok and Facebook, documenting the
   photoshoot and mailing them.
   - 1 Instagram Story set (3 frames) inviting followers to sign up for a
   card.

*Usage:* 30 days paid usage + 90 days organic usage.
*Exclusivity:* During the campaign term; exact dates and restrictions still
being confirmed.
*Timeline:* December campaign, with submission and posting dates to be
confirmed. We'd love to get you started before the weekend.

We've requested the agreement for review and asked how the credit would work.

Let us know your thoughts!
rooting for you,`;

describe("offer emails", () => {
  it("reads the labelled fields", () => {
    const o = parseOffer(OFFER)!;
    expect(o.brand).toBe("Card Shop");
    expect(o.rate).toBe(6000); expect(o.currency).toBe("USD");
    expect(o.deliverables).toBe("1 Instagram Reel, cross-posted to TikTok and Facebook, documenting the photoshoot and mailing them.; 1 Instagram Story set (3 frames) inviting followers to sign up for a card.");
    expect(o.usage).toBe("30 days paid usage + 90 days organic usage.");
    expect(o.exclusivity).toBe("During the campaign term; exact dates and restrictions still being confirmed.");
    expect(o.timeline).toBe("December campaign, with submission and posting dates to be confirmed. We'd love to get you started before the weekend.");
  });
  it("reads it out of a quoted reply too", () => {
    const quoted = OFFER.split("\n").map((l) => "> " + l).join("\n");
    expect(parseOffer(`Yes please!\n\nOn Thu, Dec 3, 2026 at 1:56 PM Zach <z@house.test> wrote:\n\n${quoted}`)?.rate).toBe(6000);
  });
  it("a chatty email is not an offer", () => { expect(parseOffer("Hi! What's your rate for a reel? Timeline: flexible")).toBeNull(); });
  it("splits a reply from what it quotes", () => {
    const u = unquote("I'm in!\n\nOn Thu, Dec 3, 2026 at 1:56 PM Zach G <\nz@house.test> wrote:\n\n> Fee: $6,000\n> more");
    expect(u.fresh).toBe("I'm in!"); expect(u.quoted).toContain("Fee: $6,000");
  });
  it("reads a yes, a no and a maybe", () => {
    expect(acceptanceSignal("Hi Zach!\n\nThis is so exciting! I'm happy to move forward with the $6,000 budget :)\n\nOn Thu wrote:\n> can't wait")).toBe("accept");
    expect(acceptanceSignal("Sounds great, let's do it")).toBe("accept");
    expect(acceptanceSignal("I think I'll pass on this one, the usage is a lot")).toBe("decline");
    expect(acceptanceSignal("Could we counter at $8k? Otherwise sounds good")).toBe("unclear");
    expect(acceptanceSignal("What are the dates?")).toBe("unclear");
  });
});

describe("Wise notifications", () => {
  it("money in from a brand", () => {
    const w = parseWise("Money received from EXAMPLE PAYER LLC", "| Hello Zachary, | | # You received 1,000 USD from EXAMPLE PAYER LLC. | | ## Payment details | | From: EXAMPLE PAYER LLC Amount received: 1,000 USD Reference: MERCURYACH Transfer Number: #2535742196 |");
    expect(w).toEqual({ type: "in", payer: "EXAMPLE PAYER LLC", amount: 1000, currency: "USD", reference: "MERCURYACH", transferId: "2535742196" });
  });
  it("a creator's copy of a payout", () => {
    const w = parseWise("You got paid by 1234567 EXAMPLE LTD.", "| Hello Mariana, | | # 1234567 EXAMPLE LTD. has sent you 600 USD. | | You should have the money in your account by 27 November. | | The reference is: Stream Remaining payment. | | Want to check its progress?");
    expect(w).toEqual({ type: "payout", amount: 600, currency: "USD", reference: "Stream Remaining payment" });
  });
  it("money we sent, to a person or their company", () => {
    expect(parseWise("Your money's been sent (#2500000001)", "Wise. | Hello Zachary, | | # 4,800 USD is on its way to EXAMPLE STUDIO LLC. | | It should arrive by today.")).toEqual({ type: "sent", payee: "EXAMPLE STUDIO LLC", amount: 4800, currency: "USD", transferId: "2500000001" });
    expect(parseWise("Transfer sent (#2500000002)", "Hello Zachary, 5600 USD is now in EXAMPLE STUDIO LLC's account. Your money got there")).toMatchObject({ type: "sent", payee: "EXAMPLE STUDIO LLC", amount: 5600 });
  });
  it("works out which jobs a transfer settles, or says it can't", () => {
    const d = (id: string, fee: number | null) => ({ id, fee }); const ids = (l: { id: string }[]) => l.map((x) => x.id);
    expect(ids(settledBy([d("a", 4800), d("b", 1600)], 4800))).toEqual(["a"]);
    expect(ids(settledBy([d("a", 19200), d("b", 7600), d("c", 1600)], 26800))).toEqual(["a", "b"]);
    expect(settledBy([d("a", 1600), d("b", 1600)], 1600)).toEqual([]);                       // either one
    expect(settledBy([d("a", 1000), d("b", 2000), d("c", 1500), d("e", 1500)], 3000)).toEqual([]);   // two ways to add up to it
    expect(settledBy([d("a", null), d("b", 900)], 4800)).toEqual([]);
  });
  it("everything else from Wise is ignored", () => {
    expect(parseWise("Your money's been sent (#2535128274)", "Wise. # 2,000 CAD is on its way to you.")).toEqual({ type: "other" });
    expect(parseWise("Lunch?", "see you at noon")).toBeNull();
  });
});

const ICS = ["BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", "DTSTART:20261204T200000Z", "DTEND:20261204T203000Z", "ORGANIZER;CN=Zach G:mailto:zach@house.test", "UID:abc123@google.com",
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;CN=Victoria S", " teele;X-NUM-GUESTS=0:mailto:victoria@house.test", "ATTENDEE;CN=leah@brand.test:mailto:leah@brand.test",
  "SUMMARY:Tiffany (@tiffanylinchen) x Card Shop | Rootfor", "LOCATION:https://meet.google.com/abc-defg-hij", "STATUS:CONFIRMED", "BEGIN:VALARM", "TRIGGER:-PT10M", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");

describe("calendar", () => {
  it("reads an invitation", () => {
    const e = parseIcs(ICS)!;
    expect(e.uid).toBe("abc123@google.com");
    expect(e.summary).toBe("Tiffany (@tiffanylinchen) x Card Shop | Rootfor");
    expect(e.start.toISOString()).toBe("2026-12-04T20:00:00.000Z");
    expect(e.end?.toISOString()).toBe("2026-12-04T20:30:00.000Z");
    expect(e.organizer).toBe("zach@house.test");
    expect(e.attendees).toEqual([{ email: "victoria@house.test", name: "Victoria Steele" }, { email: "leah@brand.test", name: null }]);
    expect(e.cancelled).toBe(false);
  });
  it("local times and cancellations", () => {
    const e = parseIcs("BEGIN:VCALENDAR\nMETHOD:CANCEL\nBEGIN:VEVENT\nUID:x\nDTSTART;TZID=Asia/Tokyo:20261201T130000\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU\nSUMMARY:Check-in\nEND:VEVENT\nEND:VCALENDAR")!;
    expect(e.start.toISOString()).toBe("2026-12-01T04:00:00.000Z");
    expect(e.cancelled).toBe(true); expect(e.rrule).toContain("INTERVAL=2");
  });
  it("expands a fortnightly series and keeps the local hour across a clock change", () => {
    const start = new Date("2026-09-01T12:00:00Z");   // 1pm in London in September (summer time)
    const o = occurrences(start, "FREQ=WEEKLY;INTERVAL=2;BYDAY=TU", new Date("2026-11-20T00:00:00Z"), new Date("2026-12-31T00:00:00Z"), "Europe/London");
    expect(o.map((d) => d.toISOString())).toEqual(["2026-11-24T13:00:00.000Z", "2026-12-08T13:00:00.000Z", "2026-12-22T13:00:00.000Z"]);
    expect(occurrences(start, "FREQ=WEEKLY;COUNT=2", new Date("2026-01-01"), new Date("2027-01-01"))).toHaveLength(2);
    expect(occurrences(start, "FREQ=WEEKLY;UNTIL=20260910T000000Z", new Date("2026-01-01"), new Date("2027-01-01"))).toHaveLength(2);
    expect(occurrences(start, null, new Date("2026-01-01"), new Date("2027-01-01"))).toEqual([start]);
  });
  it("weeks start Monday in the team's zone", () => {
    // Regina keeps one offset all year (UTC-6), so these don't depend on the zone database's daylight rules
    const fri = new Date("2026-12-04T22:02:00Z");
    expect(weekStart(fri, "America/Regina").toISOString()).toBe("2026-11-30T06:00:00.000Z");
    expect(weekStart(new Date("2026-12-07T03:00:00Z"), "America/Regina").toISOString()).toBe("2026-11-30T06:00:00.000Z");   // still Sunday evening there
    expect(weekStart(fri, "America/Regina", 1).toISOString()).toBe("2026-11-23T06:00:00.000Z");
    expect(monthStart(fri, "America/Regina").toISOString()).toBe("2026-12-01T06:00:00.000Z");
    expect(monthStart(fri, "America/Regina", 1).toISOString()).toBe("2027-01-01T06:00:00.000Z");
    expect(localDate(new Date("2026-12-05T02:00:00Z"), "America/Regina")).toBe("2026-12-04");
  });
  it("invite subjects", () => {
    expect(parseInviteSubject("Invitation: Tiffany x Card Shop | Rootfor @ Fri Dec 4, 2026 12pm - 12:30pm (PST) (Victoria Steele)")).toEqual({ verb: "invitation", title: "Tiffany x Card Shop | Rootfor" });
    expect(parseInviteSubject("Accepted: Weekly Goals @ Mon Dec 7, 2026 10am - 10:30am (CST) (Zach)")?.verb).toBe("accepted");
    expect(parseInviteSubject("Lunch?")).toBeNull();
  });
});

describe("who and what an email is about", () => {
  it("subjects", () => {
    expect(cleanSubject("[EXTERNAL] Re: RE: Fwd: Intro: Tiffany x Card Shop")).toBe("Intro: Tiffany x Card Shop");
    expect(isOfferSubject("Re: OFFER: Tiffany x Card Shop")).toBe(true);
    expect(isOfferSubject("Special offer just for you")).toBe(false);
    expect(subjectBrand("OFFER: Tiffany x Card Shop", roster)).toBe("Card Shop");
    expect(subjectBrand("[EXTERNAL] Re: Intro: Tiffany (@tiffanylinchen) x Shutterfly", roster)).toBe("Shutterfly");
    expect(subjectBrand("Andy @andyyyen + Tiffany @tiffanylinchen x Hennessy", roster)).toBe("Hennessy");
    expect(subjectBrand("LIT x Tiana Michele | The Arc", roster)).toBe("LIT");
    expect(subjectBrand("Songmont x @bytianamichele - 2026 Dec Collaboration", roster)).toBe("Songmont");
    expect(subjectBrand("Quick Turn Paid Opportunity: Febreze Small Spaces x Tiana", roster)).toBe("Febreze Small Spaces");
    expect(subjectBrand("Re: Re: tiffanylinchen x Dr. Althea collaboration", roster)).toBe("Dr. Althea");
    expect(subjectBrand("OFFER: Puma Sportstyle Campaign", roster)).toBe("Puma Sportstyle");
    expect(subjectBrand("Your Order is Confirmed!", roster)).toBeNull();
  });
  it("creators by address, handle, full name, and a first name beside an x", () => {
    expect(findCreators({ subject: "Songmont x @bytianamichele", body: "", addresses: [] }, roster)).toEqual([{ id: "tm", strength: "handle" }]);
    expect(findCreators({ subject: "Quick question", body: "", addresses: ["Tiana <TIANA@house.test>", "x@brand.test"] }, roster)).toEqual([{ id: "tm", strength: "address" }]);
    expect(findCreators({ subject: "Andy @andyyyen + Tiffany @tiffanylinchen x Hennessy", body: "", addresses: [] }, roster).map((h) => h.id).sort()).toEqual(["ay", "tf"]);
    expect(findCreators({ subject: "OFFER: Tiffany x Card Shop", body: "", addresses: [] }, roster)).toEqual([{ id: "tf", strength: "subject" }]);
    expect(findCreators({ subject: "Inquiry Tiana Michele x Instagram", body: "", addresses: [] }, roster)[0]).toEqual({ id: "tm", strength: "name" });
    // a brand contact who happens to be called Chris is not the creator
    expect(findCreators({ subject: "Invoice reminder", body: "Thanks, Chris from accounts", addresses: [] }, roster)).toEqual([]);
    expect(findCreators({ subject: "Cafe Andy x Oat Milk", body: "", addresses: [] }, roster).map((h) => h.id)).toEqual(["ca"]);
    expect(findCreators({ subject: "Paid collab for Jimmy x Wipes", body: "", addresses: [] }, roster).map((h) => h.id)).toEqual(["jm"]);
    expect(subjectBrand("Blue Bottle Cafe x Chris", roster)).toBe("Blue Bottle Cafe");
    // "Victoria" is how the trackers write Vic, and also a teammate: fine in a sheet cell, not trusted in a subject
    const withVic = [...roster, { id: "vr", name: "Vic Romero", handle: "vicccromero", aliases: ["Vic", "Victoria"] }];
    expect(matchCreator("Victoria", withVic)?.id).toBe("vr");
    expect(findCreators({ subject: "Zach x Victoria weekly", body: "", addresses: [] }, withVic, ["Zach", "Victoria"])).toEqual([]);
    expect(findCreators({ subject: "Vic x Thrift Shop", body: "", addresses: [] }, withVic, ["Zach", "Victoria"]).map((h) => h.id)).toEqual(["vr"]);
  });
  it("whoever the subject names comes first, ahead of an address or a mention in the body", () => {
    // a pitch for one creator that also lists another one further down
    const hits = findCreators({ subject: "@tiffanylinchen x Airalo", body: "Hi! We also work with @andyyyen and Tiana Michele if they are a fit.", addresses: ["rep@brand.test"] }, roster);
    expect(hits[0].id).toBe("tf");
    expect(hits.map((h) => h.id).sort()).toEqual(["ay", "tf", "tm"]);
    // addressed to one creator's inbox, but the subject is about another
    expect(findCreators({ subject: "Re: Tiffany x Card Shop", body: "", addresses: ["tiana@house.test"] }, roster).map((h) => h.id)).toEqual(["tf", "tm"]);
    // nothing in the subject: the address wins over a name in the body
    expect(findCreators({ subject: "Checking in", body: "Loved what @andyyyen posted last week.", addresses: ["tiana@house.test"] }, roster).map((h) => h.id)).toEqual(["tm", "ay"]);
  });
});

describe("nudges", () => {
  const deal = (o: Partial<NudgeDeal>): NudgeDeal => ({ id: "d1", brand: "Kroger", roster_creator_id: "jm", owner_id: "zach", stage: "booked", due_at: null, go_live_at: null, live_at: null, invoice_sent_at: null, net_terms: null, payment_due_at: null, brand_paid_at: null, project_month: null, last_activity_at: null, created_at: "2026-11-01T00:00:00Z", ledger_status: null, fee: null, ...o });
  const creators = [{ id: "jm", name: "Jimmy", manager_id: "zach", active: false }, { id: "tf", name: "Tiffany", manager_id: "zach", active: true }, { id: "jd", name: "Jimmy Drives", manager_id: "tristan", active: true }];
  const run = (deals: NudgeDeal[], today: string, pending = 0) => computeNudges({ deals, creators, pendingApprovals: pending, admins: ["zach", "victoria"], fallbackOwner: "zach" }, today);
  it("late payment, from the due date or the net terms", () => {
    const a = run([deal({ stage: "invoiced", payment_due_at: "2026-11-21", net_terms: 45 })], "2026-12-04");
    expect(a[0]).toMatchObject({ kind: "payment_late", user_id: "zach", title: "Kroger is 13 days late paying for Jimmy", detail: "Was due Nov 21, net 45", severity: 2 });
    expect(run([deal({ stage: "invoiced", invoice_sent_at: "2026-10-01" })], "2026-12-04")[0].severity).toBe(3);
    expect(run([deal({ stage: "invoiced", payment_due_at: "2026-12-20" })], "2026-12-04")).toEqual([]);
    expect(run([deal({ stage: "invoiced", ledger_status: "Overdue" })], "2026-12-04")[0].title).toBe("Kroger is overdue paying for Jimmy");
  });
  it("content overdue and due soon", () => {
    expect(run([deal({ stage: "production", due_at: "2026-12-01" })], "2026-12-04")[0]).toMatchObject({ kind: "content_overdue", title: "Jimmy's Kroger content was due Dec 1", detail: "3 days ago and nothing is live yet" });
    expect(run([deal({ stage: "booked", due_at: "2026-12-05" })], "2026-12-04")[0]).toMatchObject({ kind: "content_due", title: "Jimmy's Kroger content is due tomorrow", severity: 1 });
    expect(run([deal({ stage: "live", due_at: "2026-12-01" })], "2026-12-04")).toEqual([]);
    // the draft is late, but the day it's meant to go live hasn't come: say so instead of "nothing is live yet"
    expect(run([deal({ stage: "production", due_at: "2026-11-24", go_live_at: "2026-12-20" })], "2026-12-04")[0]).toMatchObject({ kind: "content_overdue", detail: "10 days ago, and it's meant to go live Dec 20", severity: 2 });
  });
  it("payout owed, invoice missing, quiet negotiation", () => {
    expect(run([deal({ stage: "paid", brand_paid_at: "2026-11-25" })], "2026-12-04")[0].kind).toBe("payout_due");
    expect(run([deal({ stage: "live", live_at: "2026-11-20", live_url: "https://example.com/reel/1" })], "2026-12-04")[0]).toMatchObject({ kind: "invoice_missing", title: "Kroger x Jimmy went live Nov 20 with no invoice yet" });
    // made for the brand's ads, so there's no post to point at
    expect(run([deal({ stage: "live", live_at: "2026-11-20" })], "2026-12-04")[0].title).toBe("Kroger x Jimmy was finished Nov 20 with no invoice yet");
    expect(run([deal({ stage: "negotiating", last_activity_at: "2026-11-27T10:00:00Z" })], "2026-12-04")[0]).toMatchObject({ kind: "stalled", title: "Kroger x Jimmy has been quiet for 7 days" });
    // once there's a yes, the thing to chase is the contract: it isn't booked until that's signed
    expect(run([deal({ stage: "negotiating", last_activity_at: "2026-11-27T10:00:00Z", accepted_at: "2026-11-27T10:00:00Z" })], "2026-12-04")).toMatchObject([{ kind: "contract_wait", title: "Kroger x Jimmy was agreed Nov 27 and the contract isn't signed", severity: 2 }]);
    expect(run([deal({ stage: "negotiating", accepted_at: "2026-12-03T10:00:00Z" })], "2026-12-04")).toEqual([]);
    // filed as booked in the tracker, still no signature: the same chase
    expect(run([deal({ stage: "production", accepted_at: "2026-11-27T10:00:00Z" })], "2026-12-04").map((n) => n.kind)).toEqual(["contract_wait"]);
    // signed: nothing to chase
    expect(run([deal({ stage: "booked", accepted_at: "2026-11-01T10:00:00Z", booked_at: "2026-11-03T10:00:00Z" })], "2026-12-04").filter((n) => n.kind === "contract_wait")).toEqual([]);
  });
  it("a creator with nothing next month, from the 15th, to their manager", () => {
    expect(run([], "2026-12-10")).toEqual([]);
    const n = run([deal({ roster_creator_id: "tf", stage: "booked", project_month: "2027-01-01" })], "2026-12-16");
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ kind: "no_deal", user_id: "tristan", roster_creator_id: "jd", title: "Jimmy Drives has nothing booked for January", dedupe_key: "no_deal:jd:2027-01" });
  });
  it("approvals go to the admins", () => {
    const n = run([], "2026-12-04", 3);
    expect(n.map((x) => x.user_id)).toEqual(["zach", "victoria"]);
    expect(n[0].title).toBe("3 items from the inbox need a yes or no");
  });
});

describe("how many posts a deal needs", () => {
  it("reads the count off the deliverables", () => {
    for (const [text, n] of [["Two Reels and a Story set of three frames, two rounds of edits", 2], ["5 Instagram collab posts, one a month, boosted for 14 days", 5], ["Four videos plus usage", 4], ["2x Reels", 2], ["Three long-form YouTube videos", 3], ["2 Reels, 2 TikToks", 2]] as const) expect(postsOwed(text)).toBe(n);
  });
  it("anything else is one post", () => {
    for (const text of [null, "", "1 Reel", "One 30-60-second Instagram Reel", "30–45 second YouTube integration", "8 TikTok videos, 20+ seconds each", "2 months paid usage, one posted Reel, three weeks exclusivity", "2 Story posts", "two rounds of video notes", "45 second video", "7-day pinned Reel", "50 videos"]) expect(postsOwed(text)).toBe(1);
  });
});

describe("what an event does to a deal", () => {
  const o = { commissionRate: 0.2, at: "2026-12-03T22:34:00Z" };
  it("an offer with no deal opens a negotiation the creator can't see yet", () => {
    const e = eventEffect("offer", { rate: 6000, currency: "USD", deliverables: "1 Reel", usage: "30 days paid", exclusivity: "campaign term" }, null, o);
    expect(e.create).toMatchObject({ status: "negotiating", visible: false, brand_rate: 6000, fee: 4800, commission: 1200, deliverables: "1 Reel", usage: "Usage: 30 days paid Exclusivity: campaign term" });
  });
  it("a yes is noted once and keeps tracker money; it doesn't book the deal", () => {
    const e = eventEffect("accepted", { rate: 6000 }, { status: "negotiating", brand_rate: 6500, fee: null }, o);
    expect(e.patch).toEqual({ accepted_at: "2026-12-03T22:34:00Z", commission: 1200, fee: 4800 });
    expect(eventEffect("booked", {}, { status: "in_production", accepted_at: "2026-11-01T00:00:00Z" }, o).patch).toEqual({});
  });
  it("invoice, payment, payout move forward only", () => {
    expect(eventEffect("invoice", { net_terms: 45 }, { status: "delivered" }, o).patch).toEqual({ invoice_sent_at: "2026-12-03", net_terms: 45, payment_due_at: "2027-01-17", status: "invoiced" });
    expect(eventEffect("invoice", {}, { status: "paid", invoice_sent_at: "2026-10-01" }, o).patch).toEqual({});
    expect(eventEffect("payment_in", {}, { status: "invoiced" }, o).patch).toEqual({ brand_paid_at: "2026-12-03" });
    expect(eventEffect("payout", {}, { status: "invoiced", brand_paid_at: "2026-12-01" }, o).patch).toEqual({ paid_at: "2026-12-03", status: "paid" });
    expect(eventEffect("live", { live_url: "https://x.test/p/1" }, { status: "in_production" }, o).patch).toEqual({ live_at: "2026-12-03", live_url: "https://x.test/p/1", status: "delivered" });
    expect(eventEffect("lost", { reason: "budget gone" }, { status: "negotiating" }, o).patch).toEqual({ status: "lost", lost_reason: "budget gone" });
    expect(eventEffect("lost", {}, { status: "invoiced" }, o).patch).toEqual({});
    expect(eventEffect("dates", { due: "2026-12-10" }, null, o).create).toBeNull();
  });
  it("picks the deal the event is about", () => {
    const deals = [
      { id: "a", brand: "Kroger", status: "paid", created_at: "2026-09-01" },
      { id: "b", brand: "Kroger (Online Deal Days)", status: "invoiced", created_at: "2026-10-01" },
      { id: "c", brand: "Kroger", status: "in_production", created_at: "2026-11-01" },
      { id: "d", brand: "Shutterfly", status: "negotiating", created_at: "2026-12-03" },
    ];
    expect(dealForEvent("payment_in", "Kroger", deals)?.id).toBe("b");
    expect(dealForEvent("live", "Kroger", deals)?.id).toBe("c");
    expect(dealForEvent("accepted", "Shutterfly", deals)?.id).toBe("d");
    expect(dealForEvent("offer", "Hennessy", deals)).toBeNull();
  });
});

describe("a creator's project tracker", () => {
  const rows = [
    ["Brand", "Month of Project", "Deliverables", "Stage", "DUE DATE", "Live Date", "Project Progress", "Rate (USD)", "Rate to Jimmy", "Notes"],
    ["Wipes Co", "October", "1x IG Reel + 1 Photo", "Completed", "11/2/2026", "", "Invoiced", "$12,000", "$9,600", ""],
    ["Grocer", "November", "1 short Reel", "Content due", "11/2/2026", "TBD", "In progress", "$25,000", "$20,000", "BRIEF HERE"],
    ["Skin - Glass Skin, Overnight", "November 23rd", "1 x Collab reel", "Filming", "11/23/2026", "", "", "", "", ""],
    ["Old Deal", "January 2026", "1x Reel", "Completed", "", "", "Paid", "$17,500", "$14,000", ""],
    ["", "", "", ""],
  ];
  const out = parseProjectTracker(rows, "2026-12-04");
  it("maps columns, statuses and months", () => {
    expect(out.map((r) => r.status)).toEqual(["invoiced", "in_production", "in_production", "paid"]);
    expect(out[0]).toMatchObject({ key: "wipes co|october", brand_rate: 12000, fee: 9600, due_at: "2026-11-02", projectMonth: "2026-10-01", title: "October 2026" });
    expect(out[1].notes).toBe("TBD");                       // "Deliverables" must not be mistaken for the Live column
    expect(out[1].deliverables).toBe("1 short Reel");
    expect(out[2]).toMatchObject({ projectMonth: "2026-11-01", title: "November 23rd 2026", brand_rate: null });
    expect(out[3]).toMatchObject({ projectMonth: "2026-01-01", title: "January 2026" });
  });
  it("never puts a paid job in a month that hasn't happened", () => {
    const row = (progress: string) => parseProjectTracker([rows[0], ["Boot Co", "March", "1x Reel", "", "", "", progress, "$5,000", "$4,000", ""]], "2026-12-28")[0];
    expect(row("Paid")).toMatchObject({ projectMonth: "2026-03-01", title: "March 2026" });
    expect(row("In progress")).toMatchObject({ projectMonth: "2027-03-01" });
  });
});

describe("a deal is booked when its contract is signed", () => {
  it("e-signature emails: only 'everyone has signed' counts", () => {
    expect(isEsignSender("dse_na3@docusign.net")).toBe(true);
    expect(isEsignSender("esignature-noreply@google.com")).toBe(true);
    expect(isEsignSender("noreply@mail.hellosign.com")).toBe(true);
    expect(isEsignSender("rep@brand.test")).toBe(false);
    expect(esignSignal('Completed: "Jimmy Johnson_Kroger Influencer Contract.docx (1)"')).toEqual({ done: true, doc: "Jimmy Johnson_Kroger Influencer Contract" });
    expect(esignSignal('Completed: You\'re copied on "Jimmy Johnson_Kroger Influencer Contract.docx (1)"')).toEqual({ done: true, doc: "Jimmy Johnson_Kroger Influencer Contract" });
    expect(esignSignal("Completed: Complete with Docusign: @jimmyeverydayy _ OI X Quigley Simpson X Jakks Toys Disney Princess Col...").done).toBe(true);
    expect(esignSignal("Everyone has signed Jimmy Johnson x WterWipes / Blow Out Bail Out Campaign")).toEqual({ done: true, doc: "Jimmy Johnson x WterWipes / Blow Out Bail Out Campaign" });
    const g = esignSignal('eSigned Document Ready: "[Rootfor Group - yoojinslife] Puma Paid Campaign Contract - Socially Powerful - Puma_Speedcat_Paid Campaign_V2.docx - 11/12/26, 11:28 AM.pdf"');
    expect(g.done).toBe(true); expect(g.doc).toBe("[Rootfor Group - yoojinslife] Puma Paid Campaign Contract - Socially Powerful - Puma_Speedcat_Paid Campaign_V2");
    for (const s of ["Reminder: Complete with Docusign: CardCampaign.PropsNDA", 'You signed: "Business NDA For Your Upcoming Visit"', 'Signature requested on "Influencer Agreement-Contract Victoria Romero"',
      "Voided: Complete with Docusign: props_creator_nda.docx", "Complete with Docusign: Rootfor - Props NDA.docx", "Jenno Almasol sent you Tiana Michele - Meta x Viral Nation - Mutual NDA via PandaDoc",
      'Expires in 1 day: "Tiana Michele - Meta x Viral Nation"', "Document review expired: 2026-09-14_Influencer Agreement_Saily Inc.", "Jessica Sagstetter has copied you on Jimmy Johnson_Kroger Influencer Contract.docx (1)."])
      expect(esignSignal(s).done, s).toBe(false);
  });
  it("NDAs and the agency's own paperwork are not deals", () => {
    expect(isDealPaperwork("Rootfor - Props NDA (PropsRedline) 11.16.2026 (2)")).toBe(false);
    expect(isDealPaperwork("Creator Agreement Jimmy Drives")).toBe(false);
    expect(isDealPaperwork("Tiana Michele - Meta x Viral Nation - Mutual Confidentiality and Non-Disclosure Agreement")).toBe(false);
    expect(isDealPaperwork("thelawyerangela 2.0 - Quo Paid Usage Licensing Agreement")).toBe(true);
    expect(isContractFile("UNIQLO Influencer Contract - AINSLEY WINTER OUTDOOR .docx.pdf")).toBe(true);
    expect(isContractFile("UNIQLO Influencer Contract - AINSLEY WINTER OUTDOOR .docx (1).pdf")).toBe(true);
    expect(isContractFile("26FW Winter Outdoor Campaign Brief (1).pdf")).toBe(false);
    expect(isContractFile("Karli Le Clerc Compensation Addendum.pdf")).toBe(false);
    expect(isContractFile("Invoice 0042 - Agreement ref.pdf")).toBe(false);
    expect(isContractFile("contract.png")).toBe(false);
  });
  it("a contract by email is signed when our side sends the PDF back", () => {
    const theirs = { at: "2026-12-04T18:43:02Z", ours: false, files: ["UNIQLO Influencer Contract - AINSLEY WINTER OUTDOOR .docx.pdf"], text: "See the contract attached!" };
    const back = { at: "2026-12-04T19:43:33Z", ours: true, files: ["UNIQLO Influencer Contract - AINSLEY WINTER OUTDOOR .docx (1).pdf"], text: "Hi Giuliana, Uniqlo contract looks great! Ainsley is planning to shoot outside!" };
    expect(contractSigned([back, theirs])).toEqual({ at: "2026-12-04T19:43:33Z", file: back.files[0], how: "returned" });
    expect(contractSigned([theirs])).toBeNull();
    // sending it back with changes is not signing it
    expect(contractSigned([theirs, { ...back, text: "Thanks! A few edits attached before we sign, mainly on usage." }])).toBeNull();
    expect(contractSigned([theirs, { ...back, files: ["UNIQLO Influencer Contract redline.docx"], text: "Our redlines attached." }])).toBeNull();
    // then the clean copy goes back
    expect(contractSigned([theirs, { ...back, text: "A few edits attached." }, { at: "2026-12-05T10:00:00Z", ours: false, files: ["UNIQLO Influencer Contract v2.pdf"], text: "Updated!" }, { at: "2026-12-05T12:00:00Z", ours: true, files: ["UNIQLO Influencer Contract v2 signed.pdf"], text: "All good, here you go." }])?.at).toBe("2026-12-05T12:00:00Z");
    // the brand sending a new version after our comments is not a signature
    expect(contractSigned([{ at: "2026-12-01T10:00:00Z", ours: true, files: ["Rootfor x Brand Agreement.docx"], text: "Our comments attached." }, { at: "2026-12-02T10:00:00Z", ours: false, files: ["Rootfor x Brand Agreement v2.pdf"], text: "Updated version for signature." }])).toBeNull();
    // either side saying it's fully executed, with the PDF
    expect(contractSigned([{ at: "2026-12-03T10:00:00Z", ours: false, files: ["Brand Agreement.pdf"], text: "Attached is the fully executed agreement for your records." }])?.how).toBe("executed");
    // a brief or an invoice going back and forth is nothing
    expect(contractSigned([{ ...theirs, files: ["Campaign Brief.pdf"] }, { ...back, files: ["Invoice 12.pdf"] }])).toBeNull();
  });
  it("finds the brand in a contract's name, and the right one of several deals", () => {
    expect(brandInText("WaterWipes", "Jimmy Johnson x WterWipes / Blow Out Bail Out Campaign")).toBeGreaterThanOrEqual(0.7);
    expect(brandInText("Kroger (Online Deal Days)", "Jimmy Johnson_Kroger Influencer Contract")).toBe(1);
    expect(brandInText("Quo", "thelawyerangela 2.0 - Quo Paid Usage Licensing Agreement")).toBe(1);
    expect(brandInText("Quo", "Request for a quote on usage")).toBe(0);
    expect(brandInText("Uniqlo", "Puma Paid Campaign Contract")).toBe(0);
    // the contract names the house, the tracker names the line
    expect(brandInText("Puma Sportstyle", "[Rootfor Group - yoojinslife] Puma Paid Campaign Contract - Socially Powerful - Puma_Speedcat_Paid Campaign_V2")).toBe(0.7);
    expect(brandInText("Fresh Step", "Fresh Prep Meal Kit Agreement")).toBe(0);
    expect(brandInText("Urban Outfitters", "Urban Decay Influencer Agreement")).toBe(0);
    const deals = [
      { id: "sep", brand: "Kroger", status: "invoiced", project_month: "2026-09-01", booked_at: null },
      { id: "nov", brand: "Kroger", status: "confirmed", project_month: "2026-11-01", booked_at: null },
      { id: "jul", brand: "Kroger", status: "paid", project_month: "2026-07-01", booked_at: null },
      { id: "ww", brand: "WaterWipes", status: "invoiced", project_month: "2026-11-01", booked_at: null },
    ];
    const asOf = "2026-12-04T00:00:00Z";      // read back out of the mailbox weeks later
    expect(dealForContract("Jimmy Johnson_Kroger Influencer Contract", "2026-11-06T15:00:00Z", deals, asOf)?.id).toBe("nov");
    expect(dealForContract("Jimmy Johnson_Kroger Influencer Contract", "2026-09-02T15:00:00Z", deals, asOf)?.id).toBe("sep");
    expect(dealForContract("Jimmy Johnson x WterWipes / Blow Out Bail Out Campaign", "2026-10-20T15:00:00Z", deals, asOf)?.id).toBe("ww");
    expect(dealForContract("Hatch Sleep Agreement", "2026-11-06T15:00:00Z", deals, asOf)).toBeNull();
    // the deal that already has its own contract is passed over for the one that doesn't
    const dec = { id: "dec", brand: "Kroger", status: "confirmed", project_month: "2026-12-01", booked_at: null };
    expect(dealForContract("Kroger contract", "2026-11-06T15:00:00Z", [{ ...deals[1], booked_at: "2026-10-01T00:00:00Z" }, dec], asOf)?.id).toBe("dec");
    // and when the only deal with that brand is one another contract already dated, nothing fits: a person places it
    expect(dealForContract("Kroger contract", "2026-11-06T15:00:00Z", [{ ...deals[1], booked_at: "2026-10-01T00:00:00Z" }], asOf)).toBeNull();
    // the same signing seen twice (the e-signature email, then the PDF coming back) is still that deal
    expect(dealForContract("Kroger contract", "2026-11-06T15:00:00Z", [{ ...deals[1], booked_at: "2026-11-05T20:00:00Z" }], asOf)?.id).toBe("nov");
  });
  it("doesn't hand a new contract to a deal that was already posted, invoiced or paid before the signing", () => {
    const old = { id: "old", brand: "Uniqlo", status: "paid", project_month: "2026-11-01", booked_at: null, paid_at: "2026-11-10" };
    const open = { id: "open", brand: "Uniqlo", status: "in_production", project_month: "2026-12-01", booked_at: null };
    const now = "2026-12-04T20:00:00Z";
    expect(dealForContract("UNIQLO Influencer Contract - AINSLEY WINTER OUTDOOR", "2026-12-04T19:43:33Z", [old, open], now)?.id).toBe("open");
    expect(dealForContract("UNIQLO Influencer Contract - AINSLEY WINTER OUTDOOR", "2026-12-04T19:43:33Z", [old], now)).toBeNull();
    // signed today: a deal the trackers show as long finished isn't it, even without dates to prove it
    expect(dealForContract("UNIQLO Influencer Contract", "2026-12-04T19:43:33Z", [{ id: "done", brand: "Uniqlo", status: "paid", project_month: "2026-12-01", booked_at: null }], now)).toBeNull();
    // the signed contract went back with the invoice in the same email: invoiced, but only just
    expect(dealForContract("Yesim_Travel_Cast_Guest_Agreement_Trey_Drechsel (1).docx (1).pdf", "2026-12-03T15:27:30Z", [{ id: "pod", brand: "Yesim", status: "invoiced", project_month: "2026-12-01", booked_at: null, invoice_sent_at: "2026-12-04" }], now)?.id).toBe("pod");
    // read back out of an old thread months later, the same deal is fair game: it wasn't finished when it was signed
    expect(dealForContract("UNIQLO Influencer Contract", "2026-08-20T19:43:33Z", [{ id: "done", brand: "Uniqlo", status: "paid", project_month: "2026-09-01", booked_at: null, paid_at: "2026-10-30" }], now)?.id).toBe("done");
    // a contract signed two months after a deal's month belongs to some other deal
    expect(dealForContract("UNIQLO Influencer Contract", "2026-12-04T19:43:33Z", [{ id: "oct", brand: "Uniqlo", status: "in_production", project_month: "2026-10-01", booked_at: null }], now)).toBeNull();
    // and so does one signed more than three months ahead of it
    expect(dealForContract("Yesim Marketing Service Agreement", "2026-08-21T15:34:36Z", [{ id: "jul", brand: "Yesim", status: "paid", project_month: "2026-07-01", booked_at: null }, { id: "dec", brand: "Yesim", status: "invoiced", project_month: "2026-12-01", booked_at: null }], now)?.id).toBe("jul");
  });
  it("doesn't guess between two deals a contract could equally be for", () => {
    const now = "2026-12-04T20:00:00Z";
    const oct = { id: "oct", brand: "Kroger (Online Deal Days)", status: "invoiced", project_month: "2026-10-01", booked_at: null as string | null };
    const nov = { id: "nov", brand: "Kroger", status: "in_production", project_month: "2026-11-01", booked_at: null as string | null };
    const c = contractCandidates("Jimmy Johnson_Kroger Influencer Contract", "2026-10-22T18:52:00Z", [oct, nov], now);
    expect(c.pick).toBeNull();
    expect(c.open.map((d) => d.id)).toEqual(["oct", "nov"]);
    // the contract spells out one deal's name in full
    const altra = [{ id: "diplo", brand: "Altra 50% Diplo", status: "paid", project_month: "2026-10-01", booked_at: null }, { id: "superage", brand: "Altra SuperAge", status: "invoiced", project_month: "2026-11-01", booked_at: null }];
    expect(dealForContract("CCA-2026-044 Altra SuperAge x mariianarangel", "2026-10-21T16:32:00Z", altra, now)?.id).toBe("superage");
    expect(dealForContract("Altra Influencer Agreement x mariianarangel", "2026-10-21T16:32:00Z", altra, now)).toBeNull();
    // two months apart is far enough to tell them apart
    expect(dealForContract("Kroger Influencer Contract", "2026-09-02T15:00:00Z", [{ ...oct, project_month: "2026-09-01" }, nov], now)?.id).toBe("oct");
    // once a person has said which deal it was, the countersigned copy five days later is that same contract
    const placed = { ...nov, booked_at: "2026-10-22T18:52:00Z" };
    const again = contractCandidates("Jimmy Johnson_Kroger Influencer Contract", "2026-10-27T21:04:00Z", [oct, placed], now);
    expect(again.same?.id).toBe("nov");
    expect(again.pick?.id).toBe("nov");
    // a month on, a new contract with that brand is a new signing, and nothing dated can claim it
    expect(contractCandidates("Kroger Influencer Contract", "2026-11-24T21:04:00Z", [placed], now)).toMatchObject({ same: null, open: [], pick: null });
  });
  it("a yes keeps the deal in negotiating; the signed contract books it, dated that day", () => {
    const o = { commissionRate: 0.2, at: "2026-12-03T22:34:00Z" };
    expect(eventEffect("accepted", { rate: 6000 }, null, o).create).toMatchObject({ status: "negotiating", visible: false, accepted_at: o.at, brand_rate: 6000 });
    const neg = { status: "negotiating", brand_rate: 6000 };
    expect(eventEffect("accepted", {}, neg, o).patch).toEqual({ accepted_at: o.at });
    const signed = eventEffect("signed", {}, { ...neg, accepted_at: o.at }, { commissionRate: 0.2, at: "2026-12-04T19:43:33Z" }).patch;
    expect(signed).toMatchObject({ status: "confirmed", visible: true, booked_at: "2026-12-04T19:43:33Z" });
    // already filed as booked in the tracker: the stage stands, the date becomes the signing date
    expect(eventEffect("signed", {}, { status: "in_production", booked_at: null }, o).patch).toEqual({ booked_at: o.at });
    // a date already on the deal stays: a later amendment, or a second copy of the same contract, isn't a new booking
    expect(eventEffect("signed", {}, { status: "confirmed", booked_at: "2026-12-01T00:00:00Z" }, o).patch).toEqual({});
    expect(eventEffect("signed", {}, { status: "confirmed", booked_at: "2026-12-05T00:00:00Z" }, o).patch).toEqual({});
    // unless a person matches the contract to the deal themselves: then that contract's date is the one
    expect(eventEffect("signed", {}, { status: "confirmed", booked_at: "2026-12-05T00:00:00Z" }, { ...o, replace: true }).patch).toEqual({ booked_at: o.at });
  });
});

