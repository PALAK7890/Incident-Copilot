interface Options {
  limit: number;
  maxKeys: number;
  windowMs?: number;
  clock?: () => number;
}
interface Bucket {
  credit: number;
  updated: number;
  fullAt: number;
}

export function createRateLimiter({limit, maxKeys, windowMs = 60000, clock = Date.now}: Options) {
  const buckets = new Map<string, Bucket>(); // In access order, oldest first.
  // One token costs windowMs credit units; each elapsed millisecond earns limit units.
  const capacity = limit * windowMs;
  let earliestFull = Infinity;

  function makeRoom(now: number) {
    if (buckets.size < maxKeys) return;
    if (now >= earliestFull) {
      earliestFull = Infinity;
      for (const [key, bucket] of buckets) {
        if (bucket.fullAt <= now) buckets.delete(key);
        else earliestFull = Math.min(earliestFull, bucket.fullAt);
      }
    }
    if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value!);
  }

  function check(key: string, consume: boolean) {
    if (!limit || !maxKeys) return {allowed: true, remaining: 0, retryAfterSec: 0};
    const previous = buckets.get(key);
    const now = Math.max(clock(), previous?.updated ?? -Infinity);
    let credit = previous ? Math.min(capacity, previous.credit + (now - previous.updated) * limit) : capacity;
    const allowed = credit >= windowMs;
    if (allowed && consume) credit -= windowMs;
    if (previous) buckets.delete(key);
    if (credit < capacity) {
      if (!previous) makeRoom(now);
      const fullAt = now + (capacity - credit) / limit;
      buckets.set(key, {credit, updated: now, fullAt});
      earliestFull = Math.min(earliestFull, fullAt);
    }
    return {allowed, remaining: Math.floor(credit / windowMs),
      retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil((windowMs - credit) / limit / 1000))};
  }

  return {
    take: (key: string) => check(key, true),
    peek: (key: string) => check(key, false),
    get size() { return buckets.size; },
  };
}
