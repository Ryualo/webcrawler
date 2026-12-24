/** Token bucket. */
export class Bucket {
  private tokens: number;
  private last: number;
  constructor(private readonly capacity: number, private readonly perSecond: number, now: number) {
    this.tokens = capacity;
    this.last = now;
  }
  take(now: number): boolean {
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.last) / 1000) * this.perSecond);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** Per-connection limits by message kind: [burst, per second]. */
const LIMITS: Record<string, [number, number]> = {
  chat: [6, 1], react: [4, 0.8], act: [6, 2], listen: [4, 1], ready: [8, 2], appearance: [12, 4], signal: [120, 12],
  pose: [30, 15], voice: [30, 10], ice: [4, 0.2], audio: [80, 32], other: [20, 5],
};

export class ConnectionLimits {
  private buckets = new Map<string, Bucket>();
  private strikes = 0;
  allow(kind: string, now: number): boolean {
    const k = kind in LIMITS ? kind : 'other';
    let b = this.buckets.get(k);
    if (!b) this.buckets.set(k, (b = new Bucket(...LIMITS[k], now)));
    const ok = b.take(now);
    if (!ok) this.strikes++;
    return ok;
  }
  /** A client that keeps going long after being refused is cut off. */
  get flooding() {
    return this.strikes > 400;
  }
}
