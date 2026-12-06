import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { createTrafficLimits } from '../../src/ratelimit/traffic.js';
import { incidentFixture, unlimited } from './incident-fixture.js';

export const database = {skip: !process.env.DATABASE_URL};
export const origin = 'https://traffic.example.test';

export async function trafficFixture(t: TestContext, overrides: Partial<typeof unlimited>) {
  let now = Date.parse('2026-01-01T23:59:30Z');
  const clock = () => now;
  const limits = {...unlimited, ...overrides};
  const buckets = createTrafficLimits(limits, clock);
  const f = await incidentFixture(t, undefined, {limits, clock, buckets, corsOrigins: origin});
  const key = await f.project();
  const post = (owner = key, body: object = {message:'checkout failed'}) => f.request('/events', owner, 'POST', body);
  return {...f, key, post, buckets, advance(ms: number) {now += ms;}};
}

export async function limited(response: Response, scope: string, seconds?: number) {
  assert.equal(response.status, 429);
  const header = response.headers.get('retry-after') ?? '';
  assert.match(header, /^[1-9]\d*$/);
  if (seconds !== undefined) assert.equal(Number(header), seconds);
  assert.deepEqual(await response.json(), {error:'rate_limited', scope, retryAfterSeconds:Number(header)});
}
