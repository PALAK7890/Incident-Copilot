import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { unlimited } from './support/incident-fixture.js';
import { database, limited, trafficFixture } from './support/traffic-fixture.js';

test('L20 daily admission checks UTC usage before writing the event', database, async t => {
  const f = await trafficFixture(t, {eventsPerDay:3});
  for (let i = 0; i < 3; i++) assert.equal((await f.post()).status, 201);
  await limited(await f.post(), 'daily', 30);
  const {rows} = await f.db.query('SELECT day::text, events FROM project_usage');
  assert.deepEqual(rows, [{day:'2026-01-01', events:3}]);
  assert.equal((await f.db.query('SELECT event_count FROM incidents')).rows[0].event_count, 3);
});
test('L21 concurrent daily reservations admit exactly the configured number', database, async t => {
  const f = await trafficFixture(t, {eventsPerDay:3});
  const responses = await Promise.all(Array.from({length:10}, () => f.post()));
  assert.equal(responses.filter(r => r.status === 201).length, 3);
  const rejected = responses.filter(r => r.status !== 201);
  assert.equal(rejected.length, 7);
  for (const r of rejected) await limited(r, 'daily', 30);
  assert.deepEqual((await f.db.query('SELECT events FROM project_usage')).rows, [{events:3}]);
  assert.deepEqual((await f.db.query('SELECT event_count FROM incidents')).rows, [{event_count:3}]);
});
test('L22 reservations reset at UTC midnight independently per project', database, async t => {
  const f = await trafficFixture(t, {eventsPerDay:1});
  await f.post(); await limited(await f.post(), 'daily', 30);
  const other = await f.project();
  assert.equal((await f.post(other)).status, 201);
  f.advance(30000);
  assert.equal((await f.post()).status, 201);
  await limited(await f.post(), 'daily', 86400);
  assert.equal((await f.post(other)).status, 201);
  const {rows} = await f.db.query('SELECT day::text, sum(events)::int AS total FROM project_usage GROUP BY day ORDER BY day');
  assert.deepEqual(rows, [{day:'2026-01-01',total:2},{day:'2026-01-02',total:2}]);
});

test('a failed ingestion rolls back its incident but keeps its daily reservation', database, async t => {
  const f = await trafficFixture(t, {eventsPerDay:1});
  // Force the event write to fail after the incident upsert.
  await f.db.query("ALTER TABLE events ADD CONSTRAINT fail_write CHECK (release IS NULL)");
  t.mock.method(console, 'error', () => {});
  const rejected = await f.post(f.key, {message:'test rollback', release:'reject'});
  assert.equal(rejected.status, 500);
  assert.equal((await f.db.query('SELECT id FROM events')).rowCount, 0);
  assert.equal((await f.db.query('SELECT id FROM incidents')).rowCount, 0);
  await limited(await f.post(), 'daily', 30);
  assert.deepEqual((await f.db.query('SELECT events FROM project_usage')).rows, [{events:1}]);
});

test('reapplying the usage migration preserves quotas and deleting a project removes its usage', database, async t => {
  const f = await trafficFixture(t, {eventsPerDay:1});
  const projectId = (await f.db.query('SELECT id FROM projects')).rows[0].id;
  await f.db.query('INSERT INTO project_usage (project_id, day, events) VALUES ($1, CURRENT_DATE, 1)', [projectId]);
  await f.db.query(await readFile('db/008_project_usage.sql', 'utf8'));
  assert.deepEqual((await f.db.query('SELECT events FROM project_usage')).rows, [{events:1}]);
  await f.db.query('DELETE FROM projects WHERE id=$1', [projectId]);
  assert.equal((await f.db.query('SELECT project_id FROM project_usage')).rowCount, 0);
});

test('separate api instances have independent minute buckets and one shared daily quota', database, async t => {
  const limits = {...unlimited, eventsPerMin:2, eventsPerDay:3};
  const first = await trafficFixture(t, limits);
  const second = createApp(first.db, undefined, {limits, clock:() => Date.parse('2026-01-01T23:59:30Z')})
    .listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => second.close(() => resolve())));
  await once(second, 'listening');
  const address = second.address();
  assert.ok(address && typeof address !== 'string');
  const sendToSecond = () => fetch('http://127.0.0.1:' + address.port + '/events', {method:'POST',
    headers:{Authorization:'Bearer ' + first.key,'Content-Type':'application/json'},
    body:JSON.stringify({message:'checkout failed'})});
  assert.equal((await first.post()).status, 201);
  assert.equal((await first.post()).status, 201);
  await limited(await first.post(), 'project');
  assert.equal((await sendToSecond()).status, 201);
  await limited(await sendToSecond(), 'daily', 30);
});
