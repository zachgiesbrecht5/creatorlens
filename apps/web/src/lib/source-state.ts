// Turns raw rows about each data source into "working", "slow" or "broken", with what to do about it. Pure.

export type SourceItem = { name: string; state: "ok" | "slow" | "broken"; say: string; todo?: string };
export type Connection = { ig_username: string; healthy: boolean | null; cooldown_until: string | null; last_error?: string | null; token_expires_at?: string | null; api_host?: string | null };

/** An Instagram connection Meta no longer accepts looks the same in the table as one resting after a rate limit: only the error tells them apart. */
export function connectionState(c: Connection, now = Date.now()): { state: "ok" | "slow" | "broken"; say: string } {
  const err = String(c.last_error || ""), cooling = !!c.cooldown_until && Date.parse(c.cooldown_until) > now;
  const expired = !!c.token_expires_at && Date.parse(c.token_expires_at) < now;
  if (c.healthy === false || expired || /rejected this|code=190|session has expired/i.test(err)) return { state: "broken", say: "needs reconnecting" };
  if (cooling) return { state: "slow", say: "resting after a rate limit" };
  return { state: "ok", say: "working" };
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function healthFrom(x: { connections: Connection[]; ytUsed: number; ytBudget: number; lastModelCall: string | null; failedBackups: string[]; backup?: { at: string; state?: string; failed?: string[] } | null; workerSeen: string | null; failedScans7d: number; notFound?: string[]; mailNote: string | null }, now = Date.now()): SourceItem[] {
  const out: SourceItem[] = [];
  const quiet = x.workerSeen ? (now - Date.parse(x.workerSeen)) / 60e3 : Infinity;
  out.push(quiet > 10 ? { name: "Scanner", state: "broken", say: x.workerSeen ? `last seen ${Math.round(quiet)} min ago` : "never seen", todo: "Check the worker on Railway." } : { name: "Scanner", state: "ok", say: "running" });

  const igs = x.connections.filter((c) => c.api_host !== "instagram").map((c) => ({ c, s: connectionState(c, now) })), up = igs.filter((i) => i.s.state !== "broken").length, dead = igs.filter((i) => i.s.state === "broken");
  if (!igs.length) out.push({ name: "Instagram", state: "broken", say: "no account connected", todo: "Connect one in Settings." });
  else if (dead.length) out.push({ name: "Instagram", state: up ? "slow" : "broken", say: `${dead.map((i) => "@" + i.c.ig_username).join(", ")} ${dead.length === 1 ? "needs" : "need"} reconnecting; ${up ? `every Instagram scan runs on ${up} account${up === 1 ? "" : "s"}` : "no Instagram scans can run"}`, todo: "Reconnect it in Settings." });
  else out.push({ name: "Instagram", state: igs.every((i) => i.s.state === "slow") ? "slow" : "ok", say: igs.every((i) => i.s.state === "slow") ? "resting after a rate limit" : `${up} account${up === 1 ? "" : "s"} working` });

  const pct = x.ytBudget ? x.ytUsed / x.ytBudget : 0;
  out.push({ name: "YouTube", state: pct >= 0.98 ? "slow" : "ok", say: `${x.ytUsed.toLocaleString("en-US")} of ${x.ytBudget.toLocaleString("en-US")} units used today` });

  const idle = x.lastModelCall ? (now - Date.parse(x.lastModelCall)) / 864e5 : Infinity;
  out.push(idle > 2 ? { name: "Model", state: "broken", say: x.lastModelCall ? `no successful call since ${day(x.lastModelCall)}` : "never called", todo: "Check the credit on the Anthropic account. Until then nothing is categorised and brand email is not read for offers." } : { name: "Model", state: "ok", say: "answering" });

  // The backup writes down its own result. Without that record (an older worker), the absence of an alert is all there is, and it is said that way.
  const missed = x.backup ? x.backup.failed || [] : x.failedBackups, old = !!x.backup && now - Date.parse(x.backup.at) > 36 * 36e5, half = x.backup?.state === "running" && now - Date.parse(x.backup.at) > 2 * 36e5;
  out.push(missed.length ? { name: "Backups", state: "broken", say: `last night did not save ${missed.join(", ")}`, todo: "The alert below has the reason." }
    : old || half ? { name: "Backups", state: "broken", say: `the last ${half ? "one that started" : "finished one"} was ${day(x.backup!.at)}${half ? " and did not finish" : ""}`, todo: "Check the worker on Railway." }
    : x.backup ? { name: "Backups", state: "ok", say: `saved ${day(x.backup.at)}` } : { name: "Backups", state: "ok", say: "no failure reported last night" });
  if (x.mailNote) out.push({ name: "Brand email", state: /waiting|reconnect|error|missing/i.test(x.mailNote) ? "broken" : "slow", say: x.mailNote });
  if (x.notFound?.length) out.push({ name: "Watch list", state: "slow", say: `Instagram can't find ${x.notFound.length} watched account${x.notFound.length === 1 ? "" : "s"}: ${x.notFound.slice(0, 8).map((h) => "@" + h).join(", ")}${x.notFound.length > 8 ? "…" : ""}`, todo: "Renamed, private or deleted. Correct or remove them on the watch list." });
  if (x.failedScans7d > 0) out.push({ name: "Scans", state: x.failedScans7d > 20 ? "slow" : "ok", say: `${x.failedScans7d} failed in the last 7 days` });
  return out;
}
