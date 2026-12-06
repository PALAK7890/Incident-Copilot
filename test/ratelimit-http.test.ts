import assert from 'node:assert/strict';
import test from 'node:test';
import { createKey } from '../src/keys.js';
import { database, limited, origin, trafficFixture } from './support/traffic-fixture.js';

test('L12 project ingestion quotas isolate tenants', database, async t => {
  const f = await trafficFixture(t, {eventsPerMin:1});
  assert.equal((await f.post()).status, 201);
  await limited(await f.post(), 'project', 60);
  assert.equal((await f.post(await f.project())).status, 201);
});
test('L13 an exhausted project can send again after refill', database, async t => {
  const f = await trafficFixture(t, {eventsPerMin:2});
  await f.post(); await f.post(); await limited(await f.post(), 'project', 30);
  f.advance(30000); assert.equal((await f.post()).status, 201);
});
test('L14 rejected events neither add rows nor increment usage or incident counts', database, async t => {
  const f = await trafficFixture(t, {eventsPerMin:1, eventsPerDay:10});
  await f.post(); await limited(await f.post(), 'project');
  const {rows} = await f.db.query('SELECT event_count, (SELECT count(*)::int FROM events) AS samples, (SELECT events FROM project_usage) AS usage FROM incidents');
  assert.deepEqual(rows, [{event_count:1, samples:1, usage:1}]);
});
test('L15 locked IPs receive a 429 before any project lookup', database, async t => {
  const f = await trafficFixture(t, {authFailPerMin:2});
  const spy = t.mock.method(f.db, 'query');
  for (let n = 0; n < 2; n++) assert.equal((await f.request('/incidents', createKey())).status, 401);
  assert.equal(spy.mock.callCount(), 2);
  await limited(await f.request('/incidents', f.key), 'auth', 30);
  assert.equal(spy.mock.callCount(), 2);
  f.advance(30000); assert.equal((await f.request('/incidents', f.key)).status, 200);
});
test('L16 successful authentication does not consume failure tokens', database, async t => {
  const f = await trafficFixture(t, {authFailPerMin:1});
  for (let n = 0; n < 4; n++) assert.equal((await f.request('/incidents', f.key)).status, 200);
  assert.equal((await f.request('/incidents', createKey())).status, 401);
  await limited(await f.request('/incidents', f.key), 'auth');
});
test('L17 health and CORS preflights bypass exhausted flood and auth limits', database, async t => {
  const f = await trafficFixture(t, {ipPerMin:1, authFailPerMin:1});
  await f.request('/incidents', createKey());
  for (let n = 0; n < 3; n++) {
    assert.equal((await fetch(f.base + '/health')).status, 200);
    assert.equal((await fetch(f.base + '/events', {method:'OPTIONS', headers:{Origin:origin}})).status, 204);
  }
  await limited(await f.request('/incidents', f.key), 'ip');
});
test('L18 allowed origins can read Retry-After on a 429', database, async t => {
  const f = await trafficFixture(t, {ipPerMin:1});
  await f.request('/incidents', f.key);
  const res = await fetch(f.base + '/incidents', {headers:{Origin:origin}});
  assert.equal(res.headers.get('access-control-allow-origin'), origin);
  assert.match(res.headers.get('access-control-expose-headers') ?? '', /Retry-After/i);
  await limited(res, 'ip');
});
test('L19 project API and ingestion budgets work independently', database, async t => {
  const f = await trafficFixture(t, {eventsPerMin:1, apiPerMin:1});
  assert.equal((await f.request('/incidents', f.key)).status, 200);
  await limited(await f.request('/incidents', f.key), 'project');
  assert.equal((await f.post()).status, 201);
  await limited(await f.post(), 'project');
  const other = await f.project();
  await f.post(other); await limited(await f.post(other), 'project');
  assert.equal((await f.request('/incidents', other)).status, 200);
});

test('overlapping failed lookups share the same authentication allowance', database, async t => {
  const f = await trafficFixture(t, {authFailPerMin:2});
  const badKey = createKey();
  const responses = await Promise.all(Array.from({length:8}, () => f.request('/incidents', badKey)));
  assert.equal(responses.filter(res => res.status === 401).length, 2);
  for (const res of responses.filter(r => r.status !== 401)) await limited(res, 'auth', 30);
});
