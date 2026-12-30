/** Take rows off every print because a person said so. The reason replaces "superseded…", so undoing the scanner's own
 *  clean-up never brings back something a person removed. Works with and without migration 0079. */
export async function markRejected(admin: any, match: Record<string, string>): Promise<string | null> {
  const run = (patch: Record<string, unknown>) => Object.entries(match).reduce((q: any, [k, v]) => q.eq(k, v), admin.from("partnerships").update(patch));
  const { error } = await run({ status: "rejected", status_reason: "reviewed" });
  if (!error) return null;
  return (await run({ status: "rejected" })).error?.message || null;
}
