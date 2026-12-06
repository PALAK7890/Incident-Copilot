import assert from 'node:assert/strict';
import test from 'node:test';
import { loadAnalysisInput } from '../src/analysis/store.js';
import { database, trafficFixture } from './support/traffic-fixture.js';

test('L23 a concurrent storm retains five samples and counts all twelve events', database, async t => {
  const f = await trafficFixture(t, {retained:5});
  const responses = await Promise.all(Array.from({length:12}, () => f.post()));
  const ids = new Set<string>(), counts = new Set<number>();
  for (const res of responses) {
    assert.equal(res.status, 201);
    const body = await res.json(); ids.add(body.eventId); counts.add(body.eventCount);
  }
  assert.equal(ids.size, 5); assert.equal(counts.size, 12);
  const {rows} = await f.db.query('SELECT event_count, (SELECT count(*)::int FROM events) AS samples FROM incidents');
  assert.deepEqual(rows, [{event_count:12, samples:5}]);
});
test('L24 the newest retained event carries current metadata stack and frames into analysis', database, async t => {
  const f = await trafficFixture(t, {retained:2});
  let id: string | undefined;
  for (let i = 1; i <= 4; i++) {
    const res = await f.post(f.key, {message:'checkout ' + i, release:'v' + i, environment:'zone-' + i,
      stackTrace:'Error: checkout\n    at checkout (/srv/src/pay.js:' + i + ':1)'});
    const body = await res.json(); id = body.incidentId;
    assert.equal(body.eventCount, i);
  }
  assert.ok(id);
  const {rows} = await f.db.query('SELECT message, release, environment, frames FROM events ORDER BY created_at DESC, id DESC');
  assert.equal(rows[0].message, 'checkout 4'); assert.equal(rows[0].environment, 'zone-4');
  assert.equal(rows[0].frames[0].line, 4); assert.equal(rows[1].release, 'v1');
  const input = await loadAnalysisInput(f.db, id);
  assert.equal(input?.release, 'v4'); assert.match(input?.stack_trace ?? '', /pay.js:4:1/);
});
test('L25 collapse preserves the wire contract grouping recurrence and missing-sample fallback', database, async t => {
  const f = await trafficFixture(t, {retained:1});
  const first = await (await f.post()).json(), repeated = await (await f.post()).json();
  assert.deepEqual(repeated, {...first, eventCount:2});
  assert.deepEqual(Object.keys(first).sort(), ['eventCount','eventId','incidentId']);
  await f.db.query('DELETE FROM events WHERE incident_id=$1', [first.incidentId]);
  const restored = await (await f.post()).json();
  assert.notEqual(restored.eventId, first.eventId); assert.equal(restored.incidentId, first.incidentId);
  await f.request('/incidents/' + first.incidentId + '/resolve', f.key, 'POST');
  const recurrence = await (await f.post()).json();
  assert.notEqual(recurrence.incidentId, first.incidentId); assert.equal(recurrence.eventCount, 1);
  assert.equal((await f.detail(f.key, recurrence.incidentId)).regressionOf, first.incidentId);
});
