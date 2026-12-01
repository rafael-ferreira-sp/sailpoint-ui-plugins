interface Entry {
  readonly value: unknown;
  readonly expiresAt: number;
}

/** In-memory cache whose entries expire after `ttlMs`. Concurrent loads of one key share a single request. */
export class TtlCache {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<unknown>>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get<T>(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T): void {
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs });
  }

  delete(key: string): void {
    this.entries.delete(key);
    this.pending.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.pending.clear();
  }

  /** Cached value, or the result of `loader`, which is cached on success. Failures are not cached. */
  async getOrLoad<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const cached = this.get<T>(key);
    if (cached !== undefined) {
      return cached;
    }
    const inFlight = this.pending.get(key) as Promise<T> | undefined;
    if (inFlight) {
      return inFlight;
    }
    const promise = loader().then(
      (value) => {
        if (this.pending.get(key) === promise) {
          this.pending.delete(key);
          this.set(key, value);
        }
        return value;
      },
      (error: unknown) => {
        if (this.pending.get(key) === promise) {
          this.pending.delete(key);
        }
        throw error;
      },
    );
    this.pending.set(key, promise);
    return promise;
  }
}
