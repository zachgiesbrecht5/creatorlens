import { describe, it, expect } from "vitest";
import { extractBioEmails, bioMentionsManagement, bioContact } from "./bio-email";

const addrs = (t: string) => extractBioEmails(t).map((e) => e.address);
const kinds = (t: string) => extractBioEmails(t).map((e) => e.kind);

describe("extractBioEmails", () => {
  it("finds a plain Gmail and lowercases it", () => {
    expect(extractBioEmails("NYC 📍 coffee + design\n📩 Jane.Doe@Gmail.com")).toEqual([{ address: "jane.doe@gmail.com", domain: "gmail.com", kind: "gmail" }]);
  });
  it("drops a trailing full stop and other punctuation", () => {
    expect(addrs("collabs: jane@gmail.com.")).toEqual(["jane@gmail.com"]);
    expect(addrs("(jane_doe@outlook.com)")).toEqual(["jane_doe@outlook.com"]);
  });
  it("reads the spam-dodging spellings", () => {
    expect(addrs("jane [at] gmail [dot] com")).toEqual(["jane@gmail.com"]);
    expect(addrs("jane(at)gmail(dot)com")).toEqual(["jane@gmail.com"]);
    expect(addrs("biz: jane @ gmail . com")).toEqual(["jane@gmail.com"]);
    expect(addrs("email jane.doe at gmail dot com for collabs")).toEqual(["jane.doe@gmail.com"]);
    expect(addrs("✉️ janedoe@gmail")).toEqual(["janedoe@gmail.com"]);
  });
  it("reads full-width and styled characters", () => {
    expect(addrs("ｊａｎｅ＠ｇｍａｉｌ．ｃｏｍ")).toEqual(["jane@gmail.com"]);
  });
  it("cuts text that ran into the address", () => {
    expect(addrs("jane@gmail.comDM for collabs")).toEqual(["jane@gmail.com"]);
    expect(addrs("hello@janedoe.coShop my looks")).toEqual(["hello@janedoe.co"]);
  });
  it("does not treat platform handles or mentions as emails", () => {
    expect(addrs("TikTok@jane.doe | YT@janedoe.tv")).toEqual([]);
    expect(addrs("ambassador @gymshark @alo")).toEqual([]);
    expect(addrs("logo@2x.png")).toEqual([]);
    expect(addrs("meet me at gmail hq")).toEqual([]);
  });
  it("still reads a real mailbox whose name is a platform word", () => {
    expect(addrs("snap@gmail.com")).toEqual(["snap@gmail.com"]);
  });
  it("types each address and lists the most useful first", () => {
    const t = "mgmt: jane@selectmgmt.com\npersonal janedoe@icloud.com\nhello@janedoe.com\njane@gmail.com";
    expect(addrs(t)).toEqual(["jane@gmail.com", "janedoe@icloud.com", "hello@janedoe.com", "jane@selectmgmt.com"]);
    expect(kinds(t)).toEqual(["gmail", "personal", "other", "management"]);
  });
  it("spots agency addresses", () => {
    expect(kinds("jane@whalartalent.com")).toEqual(["management"]);
    expect(kinds("talent@brandcollective.co")).toEqual(["management"]);
    expect(kinds("jane.manager@fooagency.com")).toEqual(["management"]);
    expect(kinds("hi@talentedjane.com")).toEqual(["other"]);
    expect(kinds("bookings@janedoe.com")).toEqual(["other"]);
  });
  it("dedupes and caps the list", () => {
    expect(addrs("a@gmail.com A@GMAIL.COM a@gmail.com")).toEqual(["a@gmail.com"]);
    expect(extractBioEmails("a@gmail.com b@gmail.com c@gmail.com d@gmail.com e@gmail.com f@gmail.com g@gmail.com")).toHaveLength(5);
  });
  it("handles empty input", () => { expect(extractBioEmails("")).toEqual([]); expect(extractBioEmails(null as any)).toEqual([]); });
});

describe("bioMentionsManagement", () => {
  it("catches the usual management lines", () => {
    for (const t of ["mgmt @palette", "MGMT: sam@x.com", "Management: Select", "managed by @dba", "repped by WME", "Manager: Sam", "management | hello@x.com"]) expect(bioMentionsManagement(t), t).toBe(true);
  });
  it("leaves jobs and hobbies alone", () => {
    for (const t of ["project manager by day", "social media manager", "time management tips", "secret agent energy", ""]) expect(bioMentionsManagement(t), t).toBe(false);
  });
});

describe("bioContact", () => {
  it("flags management from the address alone", () => { expect(bioContact("jane@abctalent.com").managed).toBe(true); });
  it("keeps a self-managed Gmail clean", () => { expect(bioContact("dad of 2 | jane@gmail.com")).toEqual({ emails: [{ address: "jane@gmail.com", domain: "gmail.com", kind: "gmail" }], managed: false }); });
  it("accepts null", () => { expect(bioContact(null)).toEqual({ emails: [], managed: false }); });
});

describe("own domain vs a company's", () => {
  const kind = (bio: string, handle: string, name?: string) => extractBioEmails(bio, { handle, name })[0]?.kind;
  it("recognises a domain named after the creator", () => {
    expect(kind("Brands 📧 partners@lawbymike.com", "lawbymike")).toBe("own");
    expect(kind("brand partnerships: team@karenx.com", "karenxcheng")).toBe("own");
    expect(kind("Partnerships@dadsocial.co", "dadsocial")).toBe("own");
    expect(kind("hello@lonefox.co.uk", "lonefoxhome", "Lone Fox")).toBe("own");
    expect(kind("hi@janedoe.com", "jane.doe_")).toBe("own");
  });
  it("leaves another company's domain as other (often a manager)", () => {
    expect(kind("💌 tomi@fixated.com", "tomi.timetraveler")).toBe("other");
    expect(kind("Insertrichie@keycreators.com", "insertrichie")).toBe("other");
    expect(kind("✉️ lonefox@rangemp.com", "lonefoxhome")).toBe("other");
  });
  it("still calls an agency an agency, and a managed own-domain address management", () => {
    expect(kind("everythingdad@palettemgmt.com", "theeverythingdad")).toBe("management");
    expect(kind("anna.louisa@outreachtalentgroup.com", "anna_louisa_at_home")).toBe("management");
    expect(kind("📧: management@jesssfam.org", "jesssfam")).toBe("management");
  });
  it("without a handle, a custom domain is other", () => { expect(extractBioEmails("partners@lawbymike.com")[0].kind).toBe("other"); });
  it("reads the real-world gmail with the ending left off", () => {
    expect(extractBioEmails("📍 NYC / 📧 nycnicholecollabs@gmail", { handle: "nycnichole" })[0]).toEqual({ address: "nycnicholecollabs@gmail.com", domain: "gmail.com", kind: "gmail" });
  });
});
