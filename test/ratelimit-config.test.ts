import assert from 'node:assert/strict';
import test from 'node:test';
import { rateLimitConfig } from '../src/ratelimit/config.js';
import { validateProductionConfig } from '../src/config/production.js';

test('L10 traffic settings default safely with independent zero-limit switches', () => {
  const defaults = {ipPerMin:1200, authFailPerMin:20, apiPerMin:300, eventsPerMin:600, eventsPerDay:50000,
    retained:50, maxKeys:10000, trustProxy:0};
  assert.deepEqual(rateLimitConfig({}), defaults);
  const vars = ['RATE_LIMIT_IP_PER_MIN','AUTH_FAIL_PER_MIN','API_PER_MIN_PER_PROJECT','EVENTS_PER_MIN_PER_PROJECT',
    'EVENTS_PER_DAY_PER_PROJECT','EVENTS_RETAINED_PER_INCIDENT','RATE_LIMIT_MAX_KEYS','TRUST_PROXY'];
  for (const value of ['', '-1', '0.5', 'oops', 'Infinity']) {
    assert.deepEqual(rateLimitConfig(Object.fromEntries(vars.map(v => [v,value]))), defaults);
  }
  assert.deepEqual(rateLimitConfig(Object.fromEntries(vars.map(v => [v,'0']))),
    {...defaults, ipPerMin:0, authFailPerMin:0, apiPerMin:0, eventsPerMin:0, eventsPerDay:0});
  assert.equal(rateLimitConfig({TRUST_PROXY:'5', EVENTS_RETAINED_PER_INCIDENT:'3'}).retained, 3);
});
test('L11 production requires valid proxy hops and active flood and ingestion limits', () => {
  const env = {NODE_ENV:'production', DATABASE_URL:'postgres://example/db', CORS_ORIGINS:'https://example.test'};
  const warnings: string[] = [];
  const check = (overrides: NodeJS.ProcessEnv) =>
    validateProductionConfig({...env, ...overrides}, msg => warnings.push(msg)).errors;
  for (const hops of [undefined, '', '9', 'x', 'private-config-sentinel']) assert.deepEqual(check({TRUST_PROXY:hops}), ['TRUST_PROXY']);
  for (const hops of ['0','1','5']) assert.deepEqual(check({TRUST_PROXY:hops}), []);
  for (const key of ['RATE_LIMIT_IP_PER_MIN','EVENTS_PER_MIN_PER_PROJECT']) assert.deepEqual(check({TRUST_PROXY:'1',[key]:'0'}),[key]);
  assert.doesNotMatch(warnings.join(' '), /private-config-sentinel/);
});
