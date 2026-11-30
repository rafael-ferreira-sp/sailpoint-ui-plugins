export interface PollerOptions {
  /** One polling step. Resolve `true` to stop polling (terminal state reached). */
  readonly tick: () => Promise<boolean | void>;
  /** Delay before the next tick, given how long polling has run. */
  readonly interval: (elapsedMs: number) => number;
  readonly onError?: (error: unknown) => void;
  /** Ceiling for the error backoff. */
  readonly maxBackoffMs?: number;
  readonly now?: () => number;
  /** Pauses while the document is hidden; resumes with an immediate tick. */
  readonly visibility?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
}

/** Watched-task cadence: 5 s for 2 min, then 10 s, then 30 s after 10 min. */
export const watchedTaskInterval = (elapsedMs: number): number => (elapsedMs < 120_000 ? 5_000 : elapsedMs < 600_000 ? 10_000 : 30_000);

/**
 * Sequential polling: the next tick is scheduled only after the previous one
 * settles, so slow responses never stack up. Errors back off exponentially.
 */
export class Poller {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private startedAt = 0;
  private running = false;
  private inFlight = false;
  private consecutiveErrors = 0;
  private readonly now: () => number;

  constructor(private readonly options: PollerOptions) {
    this.now = options.now ?? Date.now;
  }

  get active(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.startedAt = this.now();
    this.options.visibility?.addEventListener('visibilitychange', this.onVisibilityChange);
    void this.run();
  }

  stop(): void {
    this.running = false;
    this.clearTimer();
    this.options.visibility?.removeEventListener('visibilitychange', this.onVisibilityChange);
  }

  /** Runs a tick now, e.g. after the user clicks refresh. */
  refresh(): void {
    if (this.running && !this.inFlight) {
      this.clearTimer();
      void this.run();
    }
  }

  private readonly onVisibilityChange = (): void => {
    if (!this.running) {
      return;
    }
    if (this.isHidden()) {
      this.clearTimer();
    } else {
      this.refresh();
    }
  };

  private isHidden(): boolean {
    return this.options.visibility?.visibilityState === 'hidden';
  }

  private async run(): Promise<void> {
    if (!this.running || this.isHidden()) {
      return;
    }
    this.inFlight = true;
    let done = false;
    try {
      done = (await this.options.tick()) === true;
      this.consecutiveErrors = 0;
    } catch (error) {
      this.consecutiveErrors++;
      this.options.onError?.(error);
    } finally {
      this.inFlight = false;
    }
    if (done) {
      this.stop();
      return;
    }
    this.schedule();
  }

  private schedule(): void {
    if (!this.running || this.isHidden()) {
      return;
    }
    const base = this.options.interval(this.now() - this.startedAt);
    const delay = this.consecutiveErrors > 0 ? Math.min(base * 2 ** this.consecutiveErrors, this.options.maxBackoffMs ?? 60_000) : base;
    this.clearTimer();
    this.timer = setTimeout(() => void this.run(), delay);
  }

  private clearTimer(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
