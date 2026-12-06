import { createRateLimiter } from './bucket.js';
import type { rateLimitConfig } from './config.js';

export function createTrafficLimits(limits: ReturnType<typeof rateLimitConfig>, clock = Date.now) {
  const bucket = (limit: number) => createRateLimiter({limit, maxKeys: limits.maxKeys, clock});
  return {
    ipFlood: bucket(limits.ipPerMin),
    authFailures: bucket(limits.authFailPerMin),
    projectApi: bucket(limits.apiPerMin),
    projectEvents: bucket(limits.eventsPerMin),
  };
}
