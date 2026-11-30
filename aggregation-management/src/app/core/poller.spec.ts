import { Poller, type PollerOptions, watchedTaskInterval } from './poller';

class FakeVisibility extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  set(state: DocumentVisibilityState) {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
  asDocument() {
    return this as unknown as NonNullable<PollerOptions['visibility']>;
  }
}

describe('Poller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('ticks immediately, then on the interval, and stops when the tick reports done', async () => {
    let calls = 0;
    const tick = vi.fn(async () => ++calls >= 3);
    const poller = new Poller({ tick, interval: () => 1000 });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick).toHaveBeenCalledTimes(3);
    expect(poller.active).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it('backs off exponentially on errors and recovers', async () => {
    const onError = vi.fn();
    const tick = vi.fn().mockRejectedValueOnce(new Error('a')).mockRejectedValueOnce(new Error('b')).mockResolvedValue(undefined);
    const poller = new Poller({ tick, interval: () => 1000, onError });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1999);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(4000);
    expect(tick).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick).toHaveBeenCalledTimes(4);
    poller.stop();
  });

  it('pauses while hidden and refreshes on return', async () => {
    const visibility = new FakeVisibility();
    const tick = vi.fn(async () => undefined);
    const poller = new Poller({ tick, interval: () => 1000, visibility: visibility.asDocument() });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    visibility.set('hidden');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tick).toHaveBeenCalledTimes(1);
    visibility.set('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it('stop() cancels the pending tick', async () => {
    const tick = vi.fn(async () => undefined);
    const poller = new Poller({ tick, interval: () => 1000 });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    poller.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(tick).toHaveBeenCalledTimes(1);
  });
});

describe('watchedTaskInterval', () => {
  it('slows down as a task runs longer', () => {
    expect(watchedTaskInterval(0)).toBe(5_000);
    expect(watchedTaskInterval(119_999)).toBe(5_000);
    expect(watchedTaskInterval(120_000)).toBe(10_000);
    expect(watchedTaskInterval(600_000)).toBe(30_000);
  });
});
