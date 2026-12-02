export interface ConcurrencyOptions {
  /** Checked before each job starts; once it returns true no further jobs start. */
  readonly isCancelled?: () => boolean;
  /** Called after each job settles, with the number settled so far. */
  readonly onSettled?: (settled: number, total: number) => void;
}

/**
 * Runs `worker` over `items` with at most `limit` in flight. Results keep the
 * input order and every job is settled, so one failure never stops the rest.
 * Jobs skipped by cancellation are absent from the result (`undefined`).
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  options: ConcurrencyOptions = {},
): Promise<(PromiseSettledResult<R> | undefined)[]> {
  const results: (PromiseSettledResult<R> | undefined)[] = new Array<PromiseSettledResult<R> | undefined>(items.length).fill(undefined);
  let next = 0;
  let settled = 0;

  async function lane(): Promise<void> {
    while (next < items.length && !options.isCancelled?.()) {
      const index = next++;
      try {
        results[index] = { status: 'fulfilled', value: await worker(items[index], index) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
      options.onSettled?.(++settled, items.length);
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, () => lane()));
  return results;
}
