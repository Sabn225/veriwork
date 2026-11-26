// Slows down guessing of passwords and codes. Memory only: it resets with the server and is per instance, so keep a limit
// at your reverse proxy or firewall as well.
import { ApiError } from './errors.js';

const hits = () => (globalThis.__vwHits ||= new Map());

export function limit(key, max, windowMs, now = Date.now()) {
  const map = hits();
  const recent = (map.get(key) || []).filter((at) => now - at < windowMs);
  if (recent.length >= max) throw new ApiError('RATE_LIMITED', 429);
  recent.push(now);
  map.set(key, recent);
  if (map.size > 5000) for (const [k, list] of map) if (!list.some((at) => now - at < 3_600_000)) map.delete(k);
}

export const resetLimits = () => hits().clear();
