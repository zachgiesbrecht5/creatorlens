/**
 * A name the site check found no website for is often a scrap of a caption, so a print folds it away under "show unverified". But a shop that
 * turns our server away looks the same: The Home Depot, Dunkin' and lululemon were folded away like that. A post that says who paid is better
 * proof of a company than its website, so a brand with one stays in view, with the "unverified" note beside its name.
 */
export const unverified = (c: { site_status?: string | null; best_label?: string | null }) => c.site_status === "dead" && c.best_label !== "High";
