/**
 * Token bucket: allows short bursts of `capacity` messages, then
 * `refillPerSecond` messages per second on average.
 */
export class RateLimiter {
  private tokens: number;
  private updatedAtMs: number;
  private dropping = false;

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
    nowMs: number,
  ) {
    this.tokens = capacity;
    this.updatedAtMs = nowMs;
  }

  /**
   * Spends one token if there is one. `first_drop` marks the first refused
   * message in a row, so the sender can be told once instead of every time.
   */
  take(nowMs: number): "ok" | "first_drop" | "drop" {
    const elapsed = Math.max(0, nowMs - this.updatedAtMs);
    this.tokens = Math.min(this.capacity, this.tokens + (elapsed / 1000) * this.refillPerSecond);
    this.updatedAtMs = nowMs;
    if (this.tokens < 1) {
      const first = !this.dropping;
      this.dropping = true;
      return first ? "first_drop" : "drop";
    }
    this.dropping = false;
    this.tokens -= 1;
    return "ok";
  }
}
