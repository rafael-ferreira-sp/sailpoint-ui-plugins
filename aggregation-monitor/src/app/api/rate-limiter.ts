export interface RateLimiterOptions {
  /** Requests allowed per window. */
  readonly requests: number;
  readonly windowMs: number;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * Sliding-window limiter: at most `requests` starts in any `windowMs`. The gateway allows
 * 100 requests per 10 s per client and API version; the plugin stays below that so other
 * traffic on the same client keeps some headroom. Waiters are served in arrival order.
 */
export class RateLimiter {
  private readonly starts: number[] = [];
  private queue: Promise<void> = Promise.resolve();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: RateLimiterOptions) {
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  /** Resolves when one more request may start. */
  acquire(): Promise<void> {
    const turn = this.queue.then(() => this.waitForSlot());
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  private async waitForSlot(): Promise<void> {
    for (;;) {
      const now = this.now();
      while (this.starts.length > 0 && this.starts[0] <= now - this.options.windowMs) {
        this.starts.shift();
      }
      if (this.starts.length < this.options.requests) {
        this.starts.push(now);
        return;
      }
      await this.sleep(Math.max(1, this.starts[0] + this.options.windowMs - now));
    }
  }
}
