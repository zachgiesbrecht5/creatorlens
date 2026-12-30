let there: boolean | null = null;
/** Whether the "needs a person" mark exists yet (migration 0079). Asked once per process, and again until it does. */
export async function hasReviewMarks(admin: any): Promise<boolean> {
  if (!there) there = !(await admin.from("partnerships").select("needs_review").limit(1)).error;
  return there;
}
/** The migration was rolled back since the last look. */
export const forgetReviewMarks = () => { there = null; };
