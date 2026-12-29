// PostgREST returns at most `max_rows` (1 000 by default) per request and
// does not say when it truncated, so every "load them all" query has to
// page. Offset pages are only stable over a unique order — callers must
// `.order()` on one before `.range()`.

export const PAGE_SIZE = 1000;

/** Values per `.in()` filter. UUIDs are long and request URLs are not. */
export const IN_CHUNK_SIZE = 200;

type PageResult<T> = PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
}>;

/** Run `page` until it comes back empty, and return every row. */
export async function fetchAllRows<T>(
  page: (from: number, to: number) => PageResult<T>,
): Promise<T[]> {
  const rows: T[] = [];
  // Ends on an empty page, not a short one: a project can set `max_rows`
  // below PAGE_SIZE, which makes every page short.
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) return rows;
    rows.push(...data);
  }
}

export function chunk<T>(items: readonly T[], size = IN_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}
