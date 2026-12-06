import type { Response } from 'express';

export function rateLimited(res: Response, scope: 'ip' | 'auth' | 'project' | 'daily', retryAfterSeconds: number) {
  res.set('Retry-After', String(retryAfterSeconds)).status(429).json({error: 'rate_limited', scope, retryAfterSeconds});
}
