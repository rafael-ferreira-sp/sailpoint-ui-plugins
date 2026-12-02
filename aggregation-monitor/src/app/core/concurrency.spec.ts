import { mapWithConcurrency } from './concurrency';

describe('mapWithConcurrency', () => {
  it('never runs more than the limit at once and keeps result order', async () => {
    let active = 0;
    let peak = 0;
    const results = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (n) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return n * 2;
    });
    expect(peak).toBe(4);
    expect(results.map((r) => (r?.status === 'fulfilled' ? r.value : null))).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18]);
  });

  it('settles every job even when some fail', async () => {
    const settled: number[] = [];
    const results = await mapWithConcurrency(
      [1, 2, 3],
      2,
      async (n) => {
        if (n === 2) {
          throw new Error('boom');
        }
        return n;
      },
      { onSettled: (count) => settled.push(count) },
    );
    expect(results.map((r) => r?.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(settled).toEqual([1, 2, 3]);
  });

  it('stops starting jobs once cancelled', async () => {
    let cancelled = false;
    const started: number[] = [];
    const results = await mapWithConcurrency(
      [1, 2, 3, 4],
      1,
      async (n) => {
        started.push(n);
        cancelled = true;
      },
      { isCancelled: () => cancelled },
    );
    expect(started).toEqual([1]);
    expect(results[1]).toBeUndefined();
  });

  it('handles an empty list', async () => {
    await expect(mapWithConcurrency([], 4, async () => 1)).resolves.toEqual([]);
  });
});
