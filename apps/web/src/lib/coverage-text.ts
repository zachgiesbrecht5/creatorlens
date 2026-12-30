import type { Coverage } from "@creatorlens/engine";

// Pure helpers over a coverage record: no database, so the PDF and its tests can use them.

/** First month the reading reaches, "2025-03", or null when it goes back past any chart or was not recorded. */
export const readFrom = (c: Coverage | null): string | null => {
  if (!c || c.stopped === "end") return null;
  if (c.stopped === "window" && c.window_days && c.at) return new Date(Date.parse(c.at) - c.window_days * 864e5).toISOString().slice(0, 7);      // the window was read whole, even when its first video came later
  return c.oldest ? String(c.oldest).slice(0, 7) : null;
};

/** Does the reading reach back `months` months from now? Only then can a year be compared with the one before it. */
export function reaches(c: Coverage | null, months: number, now = new Date()): boolean {
  if (!c) return false;
  if (c.stopped === "end") return true;
  if (c.stopped === "window" && c.window_days) return c.window_days >= months * 30.4;
  if (!c.oldest) return false;
  const edge = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, now.getUTCDate()));
  return new Date(c.oldest) <= edge;
}

/** "your latest 250 public posts, back to Mar 2025": what a print is based on, for a sentence written to the creator. */
export function readPhrase(c: Coverage | null): string {
  if (!c || !c.read) return "your public posts";
  const noun = c.platform === "youtube" ? "videos" : "public posts", n = c.read.toLocaleString("en-US");
  const from = c.oldest ? new Date(c.oldest).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }) : "";
  if (c.stopped === "end") return `all ${n} of your ${noun}`;
  if (c.stopped === "window") return `your ${n} ${noun} from the last ${c.window_days ? Math.round(c.window_days / 30.4) : 24} months`;
  if (c.stopped === "unknown") return `${n} of your ${noun}`;
  return `your latest ${n} ${noun}${from ? `, back to ${from}` : ""}`;
}
