// What the app tells people about pitch history and about how much was read. Pure functions only.
import { unverified } from "./unverified";
import { describe, expect, it } from "vitest";
import type { Coverage } from "@creatorlens/engine";
import { reaches, readFrom, readPhrase } from "./coverage-text";
import { allRows } from "./rows";
import { brandKey, statusFrom, type TrackerRow } from "./tracker-status";
import { aggregateDeals } from "./ext-agg";
import { connectionState, healthFrom } from "./source-state";

const now = Date.UTC(2026, 11, 29);
const row = (o: Partial<TrackerRow>): TrackerRow => ({ brand_key: "acme", domain: null, tab: "outreach", date_sent: null, sent_by: null, creator: null, status: null, ...o });
const sent = (date: string, status: string, by = "Sam") => row({ date_sent: date, status, sent_by: by, creator: "Demo Creator" });
const fair = [row({ tab: "exclude", status: "FAIR GAME" }), row({ tab: "exclude", sent_by: "FAIR GAME", creator: "Outbound" })];

describe("pitch status", () => {
  it("does not close a brand the sheet marks FAIR GAME, whichever tab says so", () => {
    expect(statusFrom(fair, now)).toMatchObject({ state: "old", label: "fair game, try another contact" });
    expect(statusFrom([...fair, sent("2026-03-01", "Follow-Up 2")], now)).toMatchObject({ state: "old", label: "pitched 10mo ago" });
  });
  it("keeps a brand closed when any row says EXCLUDE, or when nothing gives a verdict", () => {
    expect(statusFrom([...fair, row({ tab: "exclude", status: "EXCLUDE" })], now).state).toBe("excluded");
    expect(statusFrom([row({ tab: "exclude", status: "Thu Mar 12 2026 00:00:00 GMT-0500", sent_by: "EXCLUDE" })], now)).toMatchObject({ state: "excluded", by: null });
    expect(statusFrom([row({ tab: "exclude" })], now).state).toBe("excluded");
    expect(statusFrom([sent("2026-12-01", "Do not contact")], now).state).toBe("excluded");
  });
  it("shows that a brand has answered before", () => {
    expect(statusFrom([sent("2026-06-01", "Interested 🔥"), sent("2026-12-20", "Outreach Sent", "Alex")], now)).toMatchObject({ state: "recent", replied: true, label: "replied, last pitched 9d ago", by: "Alex" });
  });
  it("counts from the last follow-up when the sheet sync kept its date", () => {
    const first = sent("2026-06-01", "Follow-Up 2");
    expect(statusFrom([first], now)).toMatchObject({ state: "old", label: "pitched 7mo ago" });
    expect(statusFrom([{ ...first, last_touch: "2026-12-19" }], now)).toMatchObject({ state: "recent", label: "pitched 10d ago", days: 10 });
    expect(statusFrom([{ ...first, last_touch: null }, sent("2026-12-20", "Outreach Sent", "Alex")], now)).toMatchObject({ days: 9, by: "Alex" });
  });
  it("says not contacted only when there is no row at all", () => {
    expect(statusFrom([], now)).toEqual({ state: "clean", label: "not contacted" });
    expect(brandKey("The Acme Co.")).toBe("acme");
  });
});

const cov = (o: Partial<Coverage>): Coverage => ({ platform: "instagram", detector: "v1", read: 250, total: 900, oldest: "2026-02-10T00:00:00Z", newest: null, stopped: "post_limit", window_days: null, sources: ["text"], at: "", ...o });
describe("what a print may claim", () => {
  it("compares two years only when both were read", () => {
    expect(reaches(cov({}), 24, new Date(now))).toBe(false);
    expect(reaches(cov({ oldest: "2024-11-01" }), 24, new Date(now))).toBe(true);
    expect(reaches(cov({ stopped: "end", read: 30 }), 24)).toBe(true);
    expect(reaches(cov({ platform: "youtube", stopped: "window", window_days: 730 }), 24)).toBe(true);
    expect(reaches(cov({ platform: "youtube", stopped: "quick", window_days: 365, oldest: "2026-01-02" }), 24)).toBe(false);
    expect(reaches(null, 12)).toBe(false);
  });
  it("names what it is based on", () => {
    expect(readPhrase(cov({}))).toBe("your latest 250 public posts, back to Feb 2026");
    expect(readPhrase(cov({ stopped: "end", read: 88 }))).toBe("all 88 of your public posts");
    expect(readPhrase(cov({ platform: "youtube", stopped: "window", read: 212, window_days: 730 }))).toBe("your 212 videos from the last 24 months");
    expect(readPhrase(null)).toBe("your public posts");
  });
  it("shades a chart only when the reading stopped short", () => {
    expect(readFrom(cov({}))).toBe("2026-02"); expect(readFrom(cov({ stopped: "end" }))).toBe(null); expect(readFrom(cov({ oldest: null }))).toBe(null);
  });
});

describe("counting past the API's ceiling", () => {
  it("pages until a short page", async () => {
    const all = Array.from({ length: 2_450 }, (_, i) => i); let calls = 0;
    expect(await allRows((a, b) => { calls++; return Promise.resolve({ data: all.slice(a, b + 1), error: null }); })).toHaveLength(2_450);
    expect(calls).toBe(3);
  });
});

describe("brand names on a print", () => {
  const brand = { name: "LEGO (?)", category: "Toys", website: null, is_mass_sponsor: false };
  const row = (creator_id: string, signal_type: string, confidence_label: string, n: number) => ({ creator_id, brand_id: "b1", signal_type, confidence_label, confidence_score: 8, evidence: "#ad #LEGOPartner", content_url: `https://x/${creator_id}${n}`, content_title: "t", published_at: "2026-11-01", brands: brand });
  it("carry a question mark only for the creator whose posts are unsure", () => {
    const got = aggregateDeals([row("sure", "Paid - explicit", "High", 1), row("sure", "Paid - brand guessed (verify)", "Medium", 2), row("unsure", "Paid - brand guessed (verify)", "Medium", 3)], [{ id: "sure", handle: "a" }, { id: "unsure", handle: "b" }]);
    expect(got.get("sure")!.map((b) => b.brand)).toEqual(["LEGO"]);
    expect(got.get("unsure")!.map((b) => b.brand)).toEqual(["LEGO (?)"]);
  });
});

describe("what the health panel claims", () => {
  const at = Date.UTC(2026, 11, 29, 12), conn = (o: object) => ({ ig_username: "house", healthy: true, cooldown_until: null, last_error: null, token_expires_at: null, api_host: "facebook", ...o });
  const base = { connections: [conn({})], ytUsed: 10, ytBudget: 9000, lastModelCall: new Date(at - 3600e3).toISOString(), failedBackups: [], workerSeen: new Date(at - 60e3).toISOString(), failedScans7d: 0, mailNote: null };
  const backups = (b: any, failed: string[] = []) => healthFrom({ ...base, backup: b, failedBackups: failed }, at).find((i) => i.name === "Backups")!;
  it("a rejected login stays broken after its day of rest is over", () => {
    const dead = conn({ last_error: "Meta rejected this Instagram connection (reconnect it in Settings): Meta 400 code=190" });
    expect(connectionState({ ...dead, cooldown_until: new Date(at - 3600e3).toISOString() }, at).state).toBe("broken");
    expect(connectionState(conn({ last_error: "Meta 403 code=4: Application request limit reached", cooldown_until: new Date(at - 3600e3).toISOString() }), at).state).toBe("ok");
  });
  it("says a backup was saved only when it wrote down that it was", () => {
    const h = (n: number) => new Date(at - n * 3600e3).toISOString();
    expect(backups({ at: h(3), state: "done", failed: [] })).toMatchObject({ state: "ok", say: "saved Dec 29" });
    expect(backups({ at: h(3), state: "done", failed: ["creators"] })).toMatchObject({ state: "broken", say: "last night did not save creators" });
    expect(backups({ at: h(60), state: "done", failed: [] }).state).toBe("broken");
    expect(backups({ at: h(4), state: "running", failed: [] }).state).toBe("broken");
    expect(backups(null)).toMatchObject({ state: "ok", say: "no failure reported last night" });
  });
});

describe("a list that cannot be read", () => {
  const page = (failFrom: number) => async (from: number) => (from >= failFrom ? { data: null, error: { message: "no answer" } } : { data: Array.from({ length: 1000 }, (_, i) => i), error: null });
  it("is never half a list, and is an error where an empty one would be a false statement", async () => {
    await expect(allRows(page(1000))).rejects.toThrow(/to the end/);
    expect(await allRows(page(0))).toEqual([]);
    await expect(allRows(page(0), 50_000, 1000, true)).rejects.toThrow(/no answer/);
  });
});

describe("a brand without a website", () => {
  it("is folded away only when no post says it paid", () => {
    expect([{ site_status: "dead", best_label: "High" }, { site_status: "dead", best_label: "Medium" }, { site_status: "unknown", best_label: "Medium" }, { site_status: "ok", best_label: "Low" }].map(unverified)).toEqual([false, true, false, false]);
  });
});
