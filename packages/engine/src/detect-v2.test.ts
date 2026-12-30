// Second-generation detectors. Every case is a pattern that production got wrong, rewritten with invented
// wording: this repository is public, so no real creator's caption is copied here.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { betterName, cleanLearned, HOUSEHOLD, isNotABrand, isOwnName, nameFor, nameKey, ownGuesses } from "./brand-names";
import { detectInstagram } from "./instagram";
import { detectInstagramV2, handleStem } from "./instagram-v2";
import { addLearnedAliases, isLearnable, resetAliases } from "./registry";
import { relationshipOf } from "./relationship";
import { loadVocabulary } from "./vocabulary";
import { buildSelfRefKeys, detectYouTube } from "./youtube";
import { detectYouTubeV2, EXTENDS, readLinks, readNames, rootOf, UNKNOWN_BRAND } from "./youtube-v2";

beforeAll(() => { loadVocabulary(); });
beforeEach(() => { resetAliases(); addLearnedAliases({ pergolux: "Pergolux", fanduel: "Fanduel", gametime: "Gametime", corsair: "Corsair", mintmobile: "Mint Mobile", bestbuy: "Best Buy", razer: "Razer", molsoncanadian: "Molson Canadian", scotiabank: "Scotiabank", dbrand: "dbrand", demco: "Demco", barclays: "Barclays" }); });

const ig = (caption: string, own = "my.own.page") => detectInstagramV2(caption, own);
const yt = (description: string, over: Record<string, unknown> = {}) => detectYouTubeV2({ title: "Weekend build", description, ...over } as any);
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const names = (rows: { brand: string }[]) => rows.map((r) => key(r.brand));

describe("Instagram v2: captions as the API returns them, with the @ removed", () => {
  it("reads a bare handle after 'with' as the brand", () => {
    const d = ig("Movie night in the garden with pergolux_us, use code DANA15 for 15% off your pergola #pergolux");
    expect(names(d)[0]).toBe("pergolux");
    expect(d[0].label).toBe("Medium");
    expect(d[0].relationship).toBe("affiliate");
  });

  it("names the brand in an #ad when the old engine picked a random word", () => {
    const caption = "Weeknight dinner sorted in ten minutes. Thank you to officialfritos for the crunch #ad #dinner";
    expect(names(ig(caption))[0]).toBe("fritos");
    expect(names(detectInstagram(caption, "my.own.page"))[0]).not.toBe("fritos");
  });

  it("matches initials in a partner tag to the handle beside it", () => {
    const d = ig("My whole summer in one bag from urbanoutfitters #UOPartner");
    expect(names(d)[0]).toBe("urbanoutfitters");
    expect(d[0].relationship).toBe("disclosed_partnership");
  });

  it("does not turn everyday words into sponsors", () => {
    for (const c of ["Thank you everyone for supporting my little page!", "Based in Toronto and obsessed with this light", "Collab with someone you admire this week", "Thanks to them we made it home"])
      expect(ig(c).filter((r) => r.label !== "Low")).toEqual([]);
  });

  it("does not call film credits an ad", () => {
    const c = "Short film out now\nDirector: jonah.k.films\n1st AC: iam_marlow\nAD: tessa_lin\nGaffer: ollie.lights";
    expect(ig(c).filter((r) => r.label !== "Low")).toEqual([]);
  });

  it("never uses the discount code as the brand", () => {
    const d = ig("Best gift I bought all year, use code “Harbor50” for $50 off");
    expect(names(d)).not.toContain("harbor50");
  });

  it("respects a denial", () => {
    expect(ig("Not sponsored, I just love pergolux_us so much").filter((r) => r.relationship === "confirmed_paid")).toEqual([]);
  });

  it("keeps commissioned work apart from paid placement", () => {
    const d = ig("Three days, two cameras, one storm. Thanks to epidemicsound for commissioning this piece");
    expect(d[0].relationship).toBe("commercial_production");
  });

  it("trusts Instagram's own label over the caption", () => {
    const d = detectInstagramV2("So proud of this one", "my.own.page", { labelPartners: ["craftklaris"] });
    expect(d[0]).toMatchObject({ relationship: "confirmed_paid", label: "High", type: "Paid - Instagram label", handle: "craftklaris" });
  });

  it("says so when a post is an ad and the brand is not named", () => {
    const d = ig("Comment LINK and I will send you the details #ad");
    expect(d.some((r) => r.review && r.relationship === "confirmed_paid")).toBe(true);
  });

  it("reads brand names out of handles", () => {
    expect(handleStem("pergolux_us")).toBe("pergolux");
    expect(handleStem("lafeeca.official")).toBe("lafeeca");
  });
});

describe("YouTube v2", () => {
  it("does not store a denial as a deal", () => {
    const text = "This channel is not sponsored by any service provider. This means we test everything ourselves.";
    expect(yt(text)).toEqual([]);
    expect(names(detectYouTube({ title: "", description: text }))).toContain("anyserviceprovider");   // what production does today
  });

  it("keeps the half of a sentence that is not a denial", () => {
    const d = yt("I was not paid for this video, but Corsair sent me this case to try.");
    expect(d.map((x) => x.relationship)).toEqual(["gifted"]);
  });

  it("stops a name at the end of its sentence", () => {
    expect(names(yt("Today's episode is brought to you by Gametime. Download the Gametime app and use code LATE."))).toEqual(["gametime"]);
    expect(names(yt("brought to you by FanDuel. Football season is around the corner"))).toEqual(["fanduel"]);
  });

  it("reads a subdomain link as one host", () => {
    expect(rootOf("go.corsair.com").root).toBe("corsair");
    expect(rootOf("aulakeyboard.co.jp").root).toBe("aulakeyboard");
    expect(names(yt("Sponsor: https://go.corsair.com/WqZ0Ve"))).toEqual(["corsair"]);
    expect(names(detectYouTube({ title: "", description: "Sponsor: https://go.corsair.com/WqZ0Ve" }))).toContain("rsair");   // what production does today
  });

  it("names the merchant behind an affiliate network", () => {
    const brand = (u: string) => key(readLinks(u)[0]?.brand || "");
    expect(brand("https://bestbuy.7tiv.net/c/1/2/3")).toBe("bestbuy");
    expect(brand("https://mint-mobile.58dp.net/c/1/2/3")).toBe("mintmobile");
    expect(brand("https://razer.a9yw.net/abc")).toBe("razer");
    expect(brand("https://bit.ly/3abc")).toBe("");
    expect(yt("Keyboard: https://razer.a9yw.net/abc")[0]).toMatchObject({ relationship: "affiliate", confidenceLabel: "Low" });
  });

  it("accepts a platform as a sponsor only when the text says it sponsored", () => {
    expect(names(yt("This video is sponsored by LinkedIn."))).toEqual(["linkedin"]);
    expect(yt("Find me on LinkedIn: https://www.linkedin.com/in/someone")).toEqual([]);
  });

  it("splits a list of sponsors and keeps one-name pairs whole", () => {
    expect(readNames("Dell, dbrand and Razer. You can check them out", 6, true).map(key)).toEqual(["dell", "dbrand", "razer"]);
    expect(names(yt("presented by Scotiabank and Molson Canadian for the pregame show"))).toEqual(["scotiabank", "molsoncanadian"]);
    expect(names(yt("sponsored by Magic & Miracles"))).toEqual(["magicmiracles"]);
  });

  it("calls a gift a gift, and a music credit nothing", () => {
    expect(yt("Corsair sent me this case for review")[0]).toMatchObject({ relationship: "gifted", confidenceLabel: "Medium" });
    expect(yt("Music provided by NoCopyrightSounds")).toEqual([]);
    expect(yt("Banking services provided by Cash App's bank partner")).toEqual([]);
  });

  it("does not read a line about sponsorship enquiries as a sponsorship", () => {
    expect(yt("Business and sponsorship enquiries: hello@example.com\nhttps://example.com/ethics").filter((x) => x.confidenceLabel === "High")).toEqual([]);
  });

  it("uses YouTube's paid-promotion flag: asks whether the clear brand paid, admits when it cannot tell", () => {
    const text = "Get 20% off with code DANA: https://www.corsair.com/dana\n\nMy camera: https://www.sony.com/a7";
    expect(yt(text)[0].confidenceLabel).toBe("Medium");
    expect(yt(text, { paidFlag: true })[0]).toMatchObject({ brand: "Corsair", relationship: "affiliate", confidenceLabel: "Medium", review: true });
    expect(yt("Sponsored by Corsair. " + text, { paidFlag: true })[0]).toMatchObject({ brand: "Corsair", relationship: "confirmed_paid", confidenceLabel: "High", review: false });
    const none = yt("Thanks for watching!", { paidFlag: true });
    expect(none).toHaveLength(1);
    expect(none[0]).toMatchObject({ brand: UNKNOWN_BRAND, review: true });
    expect(yt("Thanks for watching!", { paidFlag: false })).toEqual([]);
  });

  it("keeps the ending on a company named after an ordinary word", () => {
    expect(yt("This video is sponsored by monday.com, try it free").map((x) => x.brand)).toEqual(["Monday.com"]);
    expect(yt("Sponsored by Boot.dev. Learn backend the fun way").map((x) => x.brand)).toEqual(["Boot.dev"]);
  });

  it("does not credit a channel with sponsoring itself", () => {
    expect(detectYouTubeV2({ title: "", description: "sponsored by Demco: https://demco.com" }, buildSelfRefKeys("Demco", "demco"))).toEqual([]);
  });

  it("treats a link that continues the named sponsor as the same company", () => {
    expect(names(yt("Show is sponsored by Demco: https://www.demco-products.com/"))).toEqual(["demco"]);
  });

  it("stays fast on hostile text", () => {
    const t0 = Date.now();
    for (const s of ["a.", "sponsored by ", "our amazing friends at ", "https://a.b.c.d/e ", "use my code ", "@abc_def ", "not "]) { yt(s.repeat(1500)); ig(s.repeat(300)); }
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe("names that must never be learned or shown as brands", () => {
  it("refuses ordinary language", () => {
    for (const n of ["Everyone", "Them", "Any Service Provider", "My Sponsors", "Their Respective Manufacturers", "The Tools", "Monday"]) expect(isNotABrand(n), n).toBe(true);
    for (const n of ["Anker", "Mint Mobile", "The North Face", "Our Place", "Factor", "Bear Mattress"]) expect(isNotABrand(n), n).toBe(false);
  });

  it("drops learned names with sentence words stuck on, keeps real two-word names", () => {
    const known: Record<string, string> = { fanduel: "Fanduel", gametime: "Gametime", nordvpn: "NordVPN" };
    const out = cleanLearned({ a: "Fanduel Football Season", b: "Gametime Download", c: "Nordvpn 01", d: "Trade Coffee", e: "Uber Eats", f: "Everyone", g: "Vessi -" }, (k) => known[k], EXTENDS);
    expect(Object.values(out).sort()).toEqual(["Trade Coffee", "Uber Eats", "Vessi"]);
  });

  it("stops new ones being learned", () => {
    expect(isLearnable("Everyone", 400)).toBe(false);
    expect(isLearnable("Any Vpn Provider", 200)).toBe(false);
    expect(isLearnable("Pergolux", 12)).toBe(true);
  });
});

describe("relationship of rows stored before the field existed", () => {
  it("is worked out from the stored signal and evidence", () => {
    expect(relationshipOf("Explicit Sponsorship", "sponsored by Corsair", 9)).toBe("confirmed_paid");
    expect(relationshipOf("Gifted / PR", "gifted by Corsair")).toBe("gifted");
    expect(relationshipOf("Affiliate / code", "use code DANA15")).toBe("affiliate");
    expect(relationshipOf("Partner mention", "teaming up with Corsair")).toBe("disclosed_partnership");
    expect(relationshipOf("Link only", "https://corsair.com/x")).toBe("unverified");
  });
});

describe("the name a brand is filed under", () => {
  it("is never replaced by a guess, and replaces one", () => {
    expect(betterName("LEGO", "LEGO (?)")).toBe("LEGO");
    expect(betterName("DuckDuckGo", "Duck")).toBe("DuckDuckGo"); expect(betterName("Geniuslink", "Geni")).toBe("Geniuslink"); expect(betterName("Drinklmnt", "LMNT")).toBe("LMNT"); expect(betterName("Rokidinc", "Rokid")).toBe("Rokid");
    expect(betterName("LEGO (?)", "LEGO")).toBe("LEGO");
    expect(betterName("Visitmaine  (?)", "Visitmaine")).toBe("Visitmaine");
    expect(betterName(undefined, "Klaris (?)")).toBe("Klaris (?)");
    expect(betterName(null, "Klaris")).toBe("Klaris");
  });
  it("a name read off a web address gives way to the one a post spells out, a company's own name does not", () => {
    expect(betterName("Drinkzorvex", "Zorvex")).toBe("Zorvex"); expect(betterName("Tidewell", "Tdwl")).toBe("Tidewell"); expect(betterName("Tidewell Home", "Tidewell")).toBe("Tidewell Home");
  });
  it("keeps a written name over one read off a handle, unless ours is the known spelling", () => {
    expect(betterName("Epidemic Sound", "Epidemicsound")).toBe("Epidemic Sound");
    expect(betterName("Epidemicsound", "Epidemic Sound")).toBe("Epidemic Sound");
    expect(betterName("Square Space", "Squarespace", "Squarespace")).toBe("Squarespace");
    expect(betterName("Ugreen", "UGREEN")).toBe("UGREEN");
    expect(betterName("Feastables", "Fstbls")).toBe("Feastables");                          // the brand's own site gave the name
  });
  it("marks a guess for the creator it is about, not for everyone", () => {
    const openly = { brand_id: "lego", signal_type: "Paid - explicit", confidence_label: "High" }, guess = { brand_id: "lego", signal_type: "Paid - brand guessed (verify)", confidence_label: "Medium" };
    expect([...ownGuesses([openly, guess])]).toEqual([]);
    expect([...ownGuesses([guess])]).toEqual(["lego"]);
    expect([...ownGuesses([{ ...guess, status: "confirmed" }])]).toEqual([]);               // a person said so
    expect([...ownGuesses([guess, { brand_id: "lego", signal_type: "Hashtag only", confidence_label: "Low" }])]).toEqual(["lego"]);
    expect([...ownGuesses([{ brand_id: "x", signal_type: "Partner mention", confidence_label: "Medium", needs_review: true }])]).toEqual(["x"]);
    expect(nameFor("LEGO (?)", false)).toBe("LEGO"); expect(nameFor("LEGO", true)).toBe("LEGO (?)"); expect(nameFor("(unknown - check post)", true)).toBe("(unknown - check post)");
  });
});

describe("people and places are not brands", () => {
  const names = (t: string) => detectInstagramV2(t, "me").map((d) => d.brand);
  it("does not take a country or city for the client", () => {
    expect(names("Two weeks on the coast with tidewatersails. The team brought me on to document sailing season #croatia #dubrovnik #boatlife")).toEqual(["Tidewatersails"]);
    expect(names("A week in Costa Rica with my sister #ad")).toEqual(["(unknown - check post)"]);
    expect(names("Portugal will always feel like home. I spent a long weekend there with visit_northwind, slowing down and eating too much. #sponsored")).toEqual(["Visit Northwind"]);
    expect(detectInstagramV2("Ten days of sun #ArubaPartner", "me")[0]).toMatchObject({ brand: "Aruba", label: "High" });   // a partner tag still counts
  });
  it("does not take a host's first name for a brand", () => {
    expect(names("Thank you to Odette, Marcus, and Lena for having us in their studios")).toEqual([]);
    expect(names("Thank you Marcus for having us at the farm")).toEqual([]);
    expect(detectInstagramV2("so lucky to collaborate with Odette on this series", "me").filter((d) => d.label !== "Low")).toEqual([]);
    expect(detectInstagramV2("Thank you Klaris for sending me this ice maker", "me")[0]).toMatchObject({ brand: "Klaris (?)", label: "Low", review: true });
  });
});

describe("disclosure tags that name the brand", () => {
  it("reads #sponsored_by_X as a paid deal with X", () => {
    expect(detectInstagramV2("Desk reset with my favourite notes app #sponsored_by_Klaris", "me")[0]).toMatchObject({ brand: "Klaris", label: "High", relationship: "confirmed_paid", review: false });
    expect(detectInstagramV2("New mugs #giftedby_northwind", "me")[0]).toMatchObject({ brand: "Northwind", label: "Medium", relationship: "gifted" });
    expect(detectInstagramV2("Teamed up with Klaris to give one of you an ice maker", "me")[0]).toMatchObject({ label: "Medium", relationship: "disclosed_partnership" });
  });
});

describe("work made for a brand", () => {
  it("counts when the brand is named, with everyone who shares the credit", () => {
    const d = detectInstagramV2("Stills and a mini doc for visitnorthwind x tidewatermag, my first time directing. Thank you to Odette and Marcus for having us.", "me");
    expect(d.map((x) => [x.brand, x.label, x.relationship])).toEqual([["Visit Northwind", "Medium", "commercial_production"], ["Tidewatermag", "Medium", "commercial_production"]]);
    expect(detectInstagramV2("lookbook for tidewater.co, shot on film", "me")[0]).toMatchObject({ brand: "Tidewater", relationship: "commercial_production" });
  });
  it("does not count for a friend, a season or an album", () => {
    for (const t of ["short film for my best friend Dana", "campaign for Fall, shot last month", "stills for the upcoming album cover"]) expect(detectInstagramV2(t, "me")).toEqual([]);
  });
  it("shares a paid post between brands only when the phrase names both", () => {
    expect(detectInstagramV2("In partnership with northwind.co and tidewater_supply, ten pieces for spring", "me").map((x) => x.brand)).toEqual(["Northwind", "Tidewater Supply"]);
    expect(detectInstagramV2("This video is sponsored by northwindtrail. Thank you northwindtrail, tidewatermag, Jo and Sam for having me", "me").map((x) => x.brand)).toEqual(["Northwindtrail"]);
  });
});

describe("words of a disclosure without a disclosure", () => {
  const ig = (t: string) => detectInstagramV2(t, "me").filter((d) => d.label !== "Low").map((d) => d.brand);
  const yt = (t: string) => detectYouTubeV2({ title: "", description: t }).filter((d) => d.confidenceLabel !== "Low").map((d) => d.brand);
  beforeEach(() => { addLearnedAliases({ northwind: "Northwind", tidewater: "Tidewater" }); });
  it("Instagram: refused, past, quoted, joking, talking about ads, or somebody else's news", () => {
    for (const t of ["I turned down a paid partnership with northwind last week", "I used to work with northwind as a brand ambassador, now I buy my own", "The podcast ad goes \"this episode is sponsored by Northwind\" every time", "sponsored by my husband's credit card", "Reminder: you must write #ad or #sponsored on these posts",
      "I can't stop thinking about the new Northwind ad", "This temple was built in 200 AD", "Ad? No. Obsession? Yes. northwind", "Paid promotion: none. Just me and northwind", "honest review of the northwind boot, unpaid ad", "Northwind partnered with Tidewater and I have thoughts", "#northwindpartner? I wish", "6 rounds today #sparringpartner #boxing", "I commissioned a portrait from odette.paints and it is perfect", "My mom sent me this Northwind mixer for my birthday"]) expect(ig(t), t).toEqual([]);
  });
  it("Instagram: the real thing in the same clothes", () => {
    expect(ig("This is an #ad for northwind")).toEqual(["Northwind"]);
    expect(ig("Massive thanks to northwind for getting these to us a week early AD.")).toEqual(["Northwind"]);
    expect(ig("My first marathon, and northwind got me through it #ad")).toEqual(["Northwind"]);
    expect(ig("Northwind partnered with me on this one, use my code ODETTE10")).toEqual(["Northwind"]);
    expect(ig("Unboxing time! #northwindpaidpartner")).toEqual(["Northwind"]);
    expect(detectInstagramV2("Unboxing time! #northwindpaidpartner", "me")[0].relationship).toBe("confirmed_paid");
  });
  it("YouTube: old sponsors, other people's sponsors, letters, awards and song credits", () => {
    for (const t of ["My old sponsor Northwind dropped me. Here is why.", "Our former sponsor Northwind was caught", "The team was sponsored by Northwind until 1996", "Northwind sponsored the halftime show for a decade", "Northwind sponsors the best cliff divers in the world", "Northwind partnered with Tidewater to build a new universe", "I received a cease and desist letter from Northwind", "He received an award from Northwind at age 12", "Provided by Chillhop Music: https://chillhop.com/listen", "The meme goes: \"This video is sponsored by Northwind\". It isn't", "Sponsor: Rep. John Smith. The bill passed", "This video is sponsored by nothing and nobody"]) expect(yt(t), t).toEqual([]);
  });
  it("YouTube: polite forms that sound like denials", () => {
    expect(yt("This video would not be possible without our sponsor, Northwind.")).toEqual(["Northwind"]);
    expect(yt("Not only is Northwind sponsoring today's video, they are giving you a free month")).toEqual(["Northwind"]);
    expect(yt("If you're not already using Northwind, today's sponsor, you should be.")).toEqual(["Northwind"]);
  });
});

describe("whole names", () => {
  const first = (t: string) => detectYouTubeV2({ title: "", description: t })[0]?.brand;
  it("keep the words that belong to them", () => {
    expect(first("This video is sponsored by Call of Duty")).toBe("Call of Duty");
    expect(first("Thanks to Siege of Embers for sponsoring this video")).toBe("Siege of Embers");
    expect(first("Thank you Northern New Hampshire Credit Union for sponsoring this video")).toBe("Northern New Hampshire Credit Union");
    expect(first("Sponsored by Tidewater of course")).toBe("Tidewater");
  });
  it("use the caption's own spelling of a run-together handle", () => {
    expect(detectInstagramV2("Partnering with Tidewater Ferry on career tips. tidewaterferry #ad", "me")[0].brand).toBe("Tidewater Ferry");
    addLearnedAliases({ northwind: "Northwind" });
    expect(detectInstagramV2("New speakers from northwindaudio #ad", "me")[0].brand).toBe("Northwind");
  });
});

describe("everyday words that are companies", () => {
  it("count where a paid caption points at them, and nowhere else", () => {
    const top = (t: string) => { const d = detectInstagramV2(t, "me")[0]; return d ? `${d.brand} ${d.label}` : "-"; };
    expect(top("so excited to share this one with you all! ring #ad")).toBe("Ring High");
    expect(top("thanks to ring for making this week easier #ad")).toBe("Ring High");
    expect(top("my morning with ring is finally complete #ad")).toBe("Ring (?) Medium");        // could be jewellery: a person decides
    expect(top("she said yes! with a ring on it, finally")).toBe("-");
    expect(top("obsessed with my new template from canva #ad")).toBe("Canva High");
  });
});

describe("codes and crowdfunding", () => {
  it("name the brand when there is no link, or the link is a project page", () => {
    const yt = (t: string) => detectYouTubeV2({ title: "", description: t })[0];
    expect(yt("ZORVEX Red Light Therapy - Code \"TEST\" For 15% OFF")).toMatchObject({ brand: "ZORVEX", relationship: "affiliate", confidenceLabel: "Medium" });
    expect(yt("Check out today's sponsor: https://www.kickstarter.com/projects/x/zorvex-soft-coolers").brand).toBe("Zorvex Soft Coolers");
    expect(detectYouTubeV2({ title: "", description: "Follow @danamoore and use code TEST for 10% off at https://zorvex.com" }).map((d) => d.brand)).toEqual(["Zorvex"]);
    expect(detectYouTubeV2({ title: "", description: "Forge deals: https://www.qxdforge.com use code ME10", channelTitle: "QXD Tech" })).toEqual([]);
  });
});

describe("other languages", () => {
  it("reads the usual disclosures", () => {
    addLearnedAliases({ northwind: "Northwind" });
    for (const t of ["Bezahlte Partnerschaft mit northwind", "En partenariat avec northwind", "En colaboración con northwind", "Em parceria com northwind", "In collaborazione con northwind", "In samenwerking met northwind"]) expect(detectInstagramV2(t, "me")[0]?.brand, t).toBe("Northwind");
    expect(detectYouTubeV2({ title: "", description: "Dieses Video wird von Northwind gesponsert" })[0]).toMatchObject({ brand: "Northwind", relationship: "confirmed_paid" });
  });
});

describe("very long text", () => {
  it("is cut before it can stall a scan", () => {
    const t = Date.now(); for (const s of [" ".repeat(100_000), "\n".repeat(100_000), "sponsored by ".repeat(8000)]) { detectYouTubeV2({ title: "", description: s }); detectInstagramV2(s, "me"); }
    expect(Date.now() - t).toBeLessThan(1500);
  });
  it("whatever kind of space it is padded with", () => {
    const t = Date.now(); for (const gap of ["\u00a0", "\u3000", "\u2003", "\u200a", " \u00a0", "\t\u3000"]) for (const s of [`日本語のせつめい\nPR${gap.repeat(6000)}Zorvex様`, `提供${gap.repeat(6000)}`, `${gap.repeat(6000)}sponsored by${gap.repeat(6000)}Zorvex`]) { detectYouTubeV2({ title: s.slice(0, 300), description: s }); detectInstagramV2(s, "me"); }
    expect(Date.now() - t).toBeLessThan(2500);
  });
});

describe("an advertisement in any language or lettering", () => {
  const top = (t: string) => { const d = detectInstagramV2(t, "me")[0]; return d ? `${d.brand} ${d.relationship}` : "-"; };
  it("counts when the word stands where a disclosure stands", () => {
    addLearnedAliases({ northwind: "Northwind" });
    for (const t of ["Anzeige // slow evenings with northwind", "Anzeige/ this little clip is brought to you by me & northwind", "Reklam | min nya favorit från northwind", "#PR northwind の新しいノート、好き", "𝗮𝗱 | mornings are easier with the northwind lamp", "#sponsered by northwind", "Collaboration commerciale avec northwind"]) expect(top(t), t).toBe("Northwind confirmed_paid");
    expect(detectInstagramV2("#광고 혼자만의 평온한 시간", "me")[0]).toMatchObject({ brand: "(unknown - check post)", review: true });
  });
  it("does not count when the word means something else, or nobody paid", () => {
    for (const t of ["Sunday roast with the lads #pub #london thecopperfox", "Gestern Anzeige erstattet, jemand hat mein Rad geklaut", "Unbezahlte Werbung | mein Lieblingsstift von northwind", "Ad Astra rewatch tonight, popcorn from northwind", "#ad for neither, just my opinion on northwind", "sponsored by caffeine and poor decisions, northwind mug in hand", "Met the French ambassador at the northwind museum", "Caption template: \"thank you brandname for sending me this\""]) expect(top(t), t).not.toMatch(/confirmed_paid|ambassador|gifted/);
  });
});

describe("a handle is not the name", () => {
  const top = (t: string) => { const d = detectInstagramV2(t, "me")[0]; return d ? `${d.brand}${d.review ? " ?" : ""}` : "-"; };
  it("the caption says it again without what the owner had to add", () => {
    expect(top("#ad Good news, drinkqorvexa is anything but basic #Qorvexa")).toBe("Qorvexa");
    expect(top("#ad this happens in the new Zorvex88 flavour zorvex88au")).toBe("Zorvex88");
    expect(top("use my code AIRA for 5 off weareqorvexa #qorvexa")).toBe("Qorvexa");
    addLearnedAliases({ northwind: "Northwind" }); expect(top("Anzeige // a seasonal rotation northwindman")).toBe("Northwind");
  });
  it("beats the rival it is compared with, and the row of people under the post", () => {
    addLearnedAliases({ northwind: "Northwind" });
    expect(top("I've tried a paper notebook, Northwind, and many others. The best one I found is qorvexaapp #qorvexa #ad")).toBe("Qorvexa");
    expect(detectInstagramV2("the zorvexanz colour understood the assignment tessabelhair ida_moore #ad", "me")[0].brand).toMatch(/^Zorvexanz/);
  });
  it("loses nothing to tags that only look like an activity", () => {
    expect(detectInstagramV2("present from my family #darvoringpartner", "me")[0]?.brand).toBe("Darvoring");
    expect(detectInstagramV2("sunrise laps #runningpartner #yogapartner #YourTrustedMobilePartner", "me")).toEqual([]);
  });
  it("is not a platform mentioned in passing", () => {
    expect(top("#ad I was 30 Google searches deep before breakfast")).toBe("(unknown - check post) ?");
    expect(detectInstagramV2("in partnership with Lincoln High School we are running a bake sale", "me").filter((d) => d.score >= 4)).toEqual([]);
  });
});

describe("where a video says it is paid", () => {
  const yt = (description: string, o: { title?: string; paidFlag?: boolean } = {}) => detectYouTubeV2({ title: o.title || "", description, paidFlag: o.paidFlag }).map((d) => `${d.brand} ${d.relationship}${d.review ? " ?" : ""}`);
  it("reads chapters, titles and thank-yous with an address in them", () => {
    expect(yt("Eat well with Zorvex. Head to https://zorvex.com/me to get a free box.\n\n0:00 Intro\n14:18 Ad\n15:15 The build")).toEqual(["Zorvex affiliate ?"]);
    expect(yt("0:00 Intro\n2:45 A word from Mint Mobile\n4:05 The fix")).toEqual(["Mint Mobile confirmed_paid"]);
    expect(yt("This episode contains a paid spot for Mint Mobile.")).toEqual(["Mint Mobile confirmed_paid"]);
    expect(yt("0:00 Intro\n1:05 Sponsor: Zorvex\n2:30 The build")).toEqual(["Zorvex confirmed_paid"]);
    expect(yt("Smart ideas with an expert.", { title: "Sponsored Content: Money Wisdom" })).toEqual(["(unknown - check post) confirmed_paid ?"]);
    expect(yt("Thank you to Zorvex (https://links.example.com/zorvex-coding-video?x=1) for sponsoring this video!")[0]).toMatch(/^Zorvex confirmed_paid/);
    expect(yt("Thanks for Zorvex for sponsoring this video")[0]).toMatch(/^Zorvex confirmed_paid/);
    expect(yt("提供：Zorvex Japan\n\nクーポンコード：TEST")[0]).toMatch(/^Zorvex confirmed_paid/);
    expect(yt("Kamera: https://zorvex.com\nund mit dem Code EW20 erhaltet ihr 20$ Rabatt\n\nEin großes Dankeschön an @Zorvex, die uns die Kamera zur Verfügung gestellt haben!")[0]).toBe("Zorvex gifted");
  });
  it("leaves alone what is somebody else's", () => {
    expect(yt("Recorded live at DevDays, an event presented by Zorvex Cloud")).toEqual([]);
    expect(yt("this segment is sponsored by Big Pharma and your own bad decisions")).toEqual([]);
    expect(yt("Sony sent me a copyright strike. Here is what happened next")).toEqual([]);
  });
  it("asks a person who paid when only the mark says that somebody did", () => {
    const d = detectYouTubeV2({ title: "", description: "Zorvex desk, 25% off with my link: https://zorvex.com/me", paidFlag: true });
    expect(d.map((x) => `${x.brand} ${x.confidenceLabel} ${x.relationship} ${x.signals} ${x.review}`)).toEqual(["Zorvex Medium affiliate Discount Code, video marked as paid true"]);
    expect(ownGuesses([{ brand_id: "z", signal_type: d[0].signals, confidence_label: "Medium", needs_review: true }]).size).toBe(0);      // the name is not in doubt, only who paid
    expect(yt("Zorvex desk, 25% off with my link: https://zorvex.com/me #ZorvexPartner", { paidFlag: true })).toEqual(["Zorvex confirmed_paid"]);
    expect(yt("More on https://zorvex.com", { paidFlag: true, title: "Zorvex review" })[0]).toMatch(/ \?$/);
  });
});

describe("addresses that name nobody", () => {
  it("are not brands", () => {
    const names = (t: string) => readLinks(t).filter((l) => l.brand && !l.hidden && !l.platform).map((l) => l.brand);
    expect(names("https://link.amazon/B0abc https://zc.s.gy/GGT https://links.zorvexhq.xyz/a https://nasa.gov/x https://www.kickstarter")).not.toContain("Link.amazon");
    expect(names("https://zc.s.gy/GGT https://news.cornell.edu/x https://link.amazon/B0abc")).toEqual([]);
    expect(names("https://www.jbhifi.com.au/pages/samsung")).toEqual(["Samsung"]);
    expect(detectYouTubeV2({ title: "", description: "United States: https://bit.ly/4fKslnX" })).toEqual([]);
    expect(names("https://monday.com/x")).toEqual(["Monday.com"]);
  });
});

describe("a collab with a friend is not a deal", () => {
  const rows = (t: string) => detectInstagramV2(t, "me").map((d) => `${d.brand} ${d.label} ${d.relationship}`);
  it("stays off the print but on the list for a person to look at", () => {
    for (const t of ["a style swap collab with velvetpages !! check out her side of it", "teamed up with tess.fit for this one", "collaborating with ruth_tidewell on this dance was a dream"]) expect(rows(t), t).toEqual([expect.stringMatching(/ Low unverified$/)]);
    expect(rows("this is a collab with velvetpages where we both drew our week")).toEqual(["Velvetpages (?) Medium disclosed_partnership"]);      // nothing says shop or friend: shown as unsure
    expect(rows("thank you ruth_tidewell for having me at your studio")).toEqual([expect.stringMatching(/ Low unverified$/)]);
    expect(detectYouTubeV2({ title: "", description: "Filmed in collaboration with Tom Tidewell" })[0]).toMatchObject({ confidenceLabel: "Low", review: true });
  });
  it("is a deal when something is sold, launched or given away, or the handle is a company's", () => {
    expect(rows("a collab with zorvexpaper to give away three notebooks")).toEqual(["Zorvexpaper Medium disclosed_partnership"]);
    expect(rows("my second ever collab with zorvexusa")).toEqual([expect.stringMatching(/ Medium disclosed_partnership$/)]);
    expect(rows("I partnered with zorvexpaper to try their planner")).toEqual(["Zorvexpaper Medium disclosed_partnership"]);
  });
  it("is not the creator's when two other parties made it", () => {
    expect(rows("Tuned in collaboration with Leica, the Zorvex phone has lovely colour")).toEqual([]);
    expect(rows("the velvet bears collaboration with uniqlo is finally here!")).toEqual([]);
    expect(rows("some background on his collaboration with zorvexfilms")).toEqual([]);
  });
});

describe("names that were hard to read", () => {
  const top = (t: string) => { const d = detectInstagramV2(t, "me")[0]; return d ? `${d.brand}${d.review ? " ?" : ""}` : "-"; };
  it("two letters, an ordinary word, a number, capitals, or initials", () => {
    expect(top("matching knits and slow mornings at home hm #ad")).toBe("H&M");
    expect(top("hm, not sure about this one #ad")).toBe("(unknown - check post) ?");
    expect(top("gap but in corduroy #ad #GapCreator")).toBe("Gap");
    expect(detectInstagramV2("proud #NativeCreator over here", "me")).toEqual([]);
    expect(top("My five tips for Skyfall 6 #ad #Skyfall6")).toBe("Skyfall 6");
    expect(top("Week 12 and still going #ad #Week12")).toBe("(unknown - check post) ?");
    expect(top("AD | Thanks to ZORVEXUK for the lift while Odette is at the garage")).toBe("ZORVEXUK");
    expect(top("cannot choose between these michaelkors #mkpartner")).toBe("Michael Kors");
    expect(top("comment “Clear Desk” for the link #ad joincleardesk")).toBe("Clear Desk");
  });
  it("a shop that is the only company named is a guess for a person to check", () => { expect(top("some hosting favourites from etsy ! more in my bio #ad")).toBe("Etsy (?) ?"); });
  it("household names are spelled the way the company spells them", () => {
    expect(top("sundays with traderjoes #traderjoespartner")).toBe("Trader Joe's");
    expect(detectYouTubeV2({ title: "", description: "#toofacedpartner" })[0]).toMatchObject({ brand: "Too Faced" });
  });
});

describe("an offer with an address and no code", () => {
  it("names the brand in the address, not the page behind it", () => {
    expect(detectInstagramV2("students get 60 days free at zorvex.com/danamoore, link in bio", "me")).toEqual([expect.objectContaining({ brand: "Zorvex", relationship: "affiliate" })]);
    expect(detectInstagramV2("more on this at zorvex.com/danamoore", "me").filter((d) => d.score >= 4)).toEqual([]);
  });
  it("talk about a partner tag is not a partner tag", () => { expect(detectInstagramV2("#zorvexpartner is trending because athletes are leaving", "me")).toEqual([]); });
  it("YouTube: a sponsor thanked in a roundabout way", () => {
    expect(detectYouTubeV2({ title: "", description: "We couldn't have made this without Zorvex, who are sponsoring today's episode: https://zorvex.com/test" })[0]).toMatchObject({ brand: "Zorvex", relationship: "confirmed_paid" });
    expect(detectYouTubeV2({ title: "", description: "Dieses Video wird präsentiert von Zorvex: https://zorvex.com/test" })[0]).toMatchObject({ brand: "Zorvex", relationship: "confirmed_paid" });
  });
});

describe("the key a brand is filed under", () => {
  it("keeps the letter under an accent, so one company has one record", () => {
    expect([nameKey("L'Oréal Paris"), nameKey("@Kérastase"), nameKey("Clé de Peau Beauté"), nameKey("H&M")]).toEqual(["lorealparis", "kerastase", "cledepeaubeaute", "hm"]);
    for (const [k, name] of Object.entries(HOUSEHOLD)) if (!["chevy", "skl", "elfbeauty", "michaelsstores", "joindeleteme", "jossandmain", "ouraring"].includes(k)) expect(nameKey(name), name).toBe(k);
  });
  it("a tourist board is not the place, and a split handle reads like a name", () => {
    const top = (t: string) => detectInstagramV2(t, "me")[0]?.brand;
    expect(top("four quiet days in Maine, thank you visitmaine for sponsoring this trip #ad #visitmaine")).toBe("Visit Maine");
    expect(top("paid partnership with visitsandiego, sunny picnics in San Diego #ad")).toBe("Visit San Diego");
    expect(top("I partnered with zorvex_paper to try their planner")).toBe("Zorvex Paper");
  });
  it("our spelling wins over one the app learned from a handle", () => {
    addLearnedAliases({ epidemicsound: "Epidemicsound", yslbeauty: "Yslbea" });
    expect(detectInstagramV2("#ad #epidemicsoundpartner new edit is live", "me")[0].brand).toBe("Epidemic Sound");
    expect(detectYouTubeV2({ title: "", description: "Sponsored by https://epidemicsound.com/me" })[0].brand).toBe("Epidemic Sound");
  });
});

describe("a creator's own name", () => {
  it("is their brand when only filler is left over", () => {
    for (const [brand, ...creator] of [["Hellotidewell", "tidewell"], ["Shop Tidewell", "tidewell"], ["To5tide", "9to5tide"], ["Danamoore10", "dana.moore"], ["The Tidewell Museum", "x", "Tidewell Museum"]]) expect(isOwnName(brand, creator), brand).toBe(true);
  });
  it("is not a company somebody's name happens to contain, nor a sponsor's link with their name in it", () => {
    for (const [brand, ...creator] of [["Coach", "x", "Ben | Fitness Coach for Dads"], ["Chase", "chasesdayoff", "Chase Tidewell"], ["Ashley", "ashleytidewell"], ["Brightcotidewell", "tidewell"], ["Welch's", "emilywelchathome"], ["Gap", "gap"], ["Zorvex", null as any]]) expect(isOwnName(brand, creator), brand).toBe(false);
  });
});

describe("what a third set of unseen posts got wrong", () => {
  const top = (t: string) => { const d = detectInstagramV2(t, "me")[0]; return d ? `${d.brand} ${d.label} ${d.relationship}${d.review ? " ?" : ""}` : "-"; };
  const said = (t: string) => detectYouTubeV2({ title: "", description: t }).map((d) => `${d.brand} ${d.confidenceLabel} ${d.relationship}${d.review ? " ?" : ""}`);
  it("a sponsor thanked, named first, or listed", () => {
    for (const t of ["huge thanks to zorvex for sponsoring this reel", "tysm zorvex for sponsoring!", "zorvex sponsored this video and I love them", "Sponsor: zorvex_hq\nnew video is live", "today's sponsor zorvex_hq has a sale on", "zorvex paid me to show you my desk"]) expect(top(t), t).toBe("Zorvex High confirmed_paid");
    expect(top("thanks to corsair for sponsoring this video")).toBe("Corsair High confirmed_paid");
    expect(top("hotel covered by zorvexhotels, thoughts are mine")).toBe("Zorvexhotels Medium gifted");
    expect(top("I'm the new face of zorvexskin!!")).toBe("Zorvexskin Medium ambassador");
    expect(top("our third ceramics collection with zorvexhome is here")).toBe("Zorvexhome Medium disclosed_partnership");
    expect(top("my dream collaboration with zorvexaudio is finally here")).toMatch(/^Zorvexaudio/);
  });
  it("nobody paid", () => {
    for (const t of ["thanks to my parents for sponsoring this trip", "thanks to everyone for sponsoring this video", "thank you to our local bakery for sponsoring our school team", "nobody paid me to say this but zorvex rocks", "enter the code on the sticker and graco sends you a free buckle"]) expect(detectInstagramV2(t, "me").filter((d) => d.score >= 4), t).toEqual([]);
  });
  it("Latin letters in a Korean, Finnish, Polish or Turkish post", () => {
    expect(top("#협찬 zorvexseller ⠀ 새해를 미리 준비하는 마음으로 만들어 본 겨울 소품입니다")).toMatch(/^Zorvex\w* High confirmed_paid$/);
    expect(top("Kaupallinen yhteistyö: zorvexhome ja meidän joulupöytä")).toBe("Zorvexhome High confirmed_paid");
    expect(top("Współpraca reklamowa z zorvexpl moja zimowa rutyna")).toMatch(/^Zorvex\w* High confirmed_paid$/);
    expect(top("#işbirliği zorvexmoda ile sonbahar kombinlerim")).toMatch(/^Zorvexmoda (?:High|Medium) confirmed_paid/);
  });
  it("a household name in passing does not beat the account that was tagged", () => {
    expect(top("#ad packing my Samsonite with wanderlyn cubes")).toBe("Wanderlyn (?) Medium confirmed_paid ?");
    expect(top("#ad my new Samsonite is finally here")).toBe("Samsonite High confirmed_paid");
  });
  it("a contraction, and two plain words run together, are not the brand", () => {
    expect(top("#ad the best week. Couldn’t be more excited")).not.toMatch(/^Couldn/);
    expect(top("#ad slow morning with getzorvex , budget day #tips #money weekendmoney")).toMatch(/^(?:Get)?zorvex/i);
  });
  it("YouTube: the word code is not a code, and a sender we do not know is shown as unsure", () => {
    expect(said("My Codex + Claude Code workflow")).toEqual([]);
    expect(said("Scan the QR code above for the parts list: https://zorvex.com/list")).toEqual(["Zorvex Low unverified"]);
    expect(said("Use code ZACH10 at Zorvex: https://zorvex.com")).toEqual(["Zorvex Medium affiliate"]);
    expect(said("Thanks to Zorvex for sending this over")).toEqual(["Zorvex Medium gifted ?"]);
    expect(said("Thanks to Tom for sending this over")).toEqual(["Tom Low gifted ?"]);
    expect(said("I received this question from Zorvina")).toEqual(["Zorvina Low gifted ?"]);
  });
});
