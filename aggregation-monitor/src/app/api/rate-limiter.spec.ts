import { RateLimiter } from './rate-limiter';

/** A limiter on a fake clock: sleeping advances time instead of waiting. */
function fakeClock(requests: number, windowMs: number) {
  let now = 0;
  const sleeps: number[] = [];
  const limiter = new RateLimiter({
    requests,
    windowMs,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms);
      now += ms;
    },
  });
  return { limiter, sleeps, time: () => now, advance: (ms: number) => (now += ms) };
}

describe('RateLimiter', () => {
  it('lets the first requests of a window start at once', async () => {
    const { limiter, sleeps } = fakeClock(3, 1000);
    await Promise.all([limiter.acquire(), limiter.acquire(), limiter.acquire()]);
    expect(sleeps).toEqual([]);
  });

  it('holds the next request until the oldest start leaves the window', async () => {
    const { limiter, sleeps, time, advance } = fakeClock(2, 1000);
    await limiter.acquire();
    advance(300);
    await limiter.acquire();
    await limiter.acquire();
    expect(sleeps).toEqual([700]);
    expect(time()).toBe(1000);
  });

  it('serves waiters in arrival order and never exceeds the limit in any window', async () => {
    const { limiter, time } = fakeClock(5, 10_000);
    const starts: number[] = [];
    await Promise.all(Array.from({ length: 23 }, () => limiter.acquire().then(() => starts.push(time()))));
    expect(starts).toHaveLength(23);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    for (const start of starts) {
      expect(starts.filter((s) => s >= start && s < start + 10_000).length).toBeLessThanOrEqual(5);
    }
  });
});
