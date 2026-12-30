/** Every row of a query. The database API returns at most 1,000 rows per request whatever .limit() asks for, so
 *  anything that counts or totals has to page. `page` must apply a stable order and the range it is given.
 *  `must`: an empty list would be a false statement, so a first page that fails throws too. */
export async function allRows<T = any>(page: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: { message: string } | null }>, max = 50_000, size = 1000, must = false): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += size) {
    let { data, error } = await page(from, from + size - 1);
    if (error) ({ data, error } = await page(from, from + size - 1));                               // once more: most failures here pass
    // The first page failing is a missing table or column, and callers handle an empty list. A later one failing would pass half a list off as the whole.
    if (error) { console.error("allRows", error.message); if (from > 0 || must) throw new Error(`a list could not be read to the end: ${error.message}`); break; }
    out.push(...((data || []) as T[]));
    if (!data || data.length < size) break;
  }
  return out;
}
