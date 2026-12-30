import { nameFor, ownGuesses } from "@creatorlens/engine";
import { allRows } from "@/lib/rows";
import { hasReviewMarks, forgetReviewMarks } from "@/lib/review-marks";

/** Brand names as this creator's own posts support them. The stored name carries "(?)" from whichever scan touched the
 *  brand last, for everyone; here it shows only when this creator's evidence is a guess. */
export async function ownNames<T extends { brand_id: string; brand: string }>(admin: any, creatorId: string, cards: T[]): Promise<T[]> {
  if (!cards.length) return cards;
  let hasReview = await hasReviewMarks(admin);
  const read = () => allRows<{ brand_id: string; signal_type: string | null; confidence_label: string | null; status: string | null; needs_review?: boolean }>((a, b) =>
    admin.from("partnerships").select(`brand_id,signal_type,confidence_label,status${hasReview ? ",needs_review" : ""}`).eq("creator_id", creatorId).neq("status", "rejected").order("id").range(a, b));
  let rows = await read();
  if (!rows.length && hasReview) { forgetReviewMarks(); hasReview = false; rows = await read(); }      // the migration was rolled back since the last look
  if (!rows.length) return cards;
  const unsure = ownGuesses(rows);
  return cards.map((c) => ({ ...c, brand: nameFor(c.brand, unsure.has(c.brand_id)) }));
}
