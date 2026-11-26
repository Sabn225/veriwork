// A small sliding-window limiter for sensitive operations (webhooks, payout destination changes, verification lookups, financial commands).
// In-memory: fine for one server process. Behind several instances use a shared store (Redis or the database) with the same interface.
import { ERR } from './constants.js';
import { fail } from './errors.js';

export const DEFAULT_RULES = Object.freeze({
  default: { max: 120, windowMs: 60_000 },
  webhook: { max: 600, windowMs: 60_000 },
  verify: { max: 60, windowMs: 60_000 },
  destination: { max: 5, windowMs: 3_600_000 },
  apply: { max: 20, windowMs: 3_600_000 },
  submit: { max: 30, windowMs: 3_600_000 },
  dispute: { max: 10, windowMs: 86_400_000 },
});

export function createRateLimiter({ clock, rules = DEFAULT_RULES }) {
  const hits = new Map();
  return {
    // Records one use of `bucket` by `key` and throws RATE_LIMITED when the window is full.
    check(bucket, key) {
      const rule = rules[bucket] || rules.default;
      const now = clock.now();
      const id = `${bucket}:${key}`;
      const recent = (hits.get(id) || []).filter((t) => now - t < rule.windowMs);
      if (recent.length >= rule.max) {
        hits.set(id, recent);
        fail(ERR.RATE_LIMITED, 'Too many attempts. Please wait before trying again.', { bucket, retryAfterMs: rule.windowMs - (now - recent[0]) });
      }
      recent.push(now);
      hits.set(id, recent);
    },
    reset: () => hits.clear(),
  };
}
