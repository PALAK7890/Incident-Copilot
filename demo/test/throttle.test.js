import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { captureException, close, getStats, init } from 'incident-copilot-sdk';
import { database, trafficFixture } from '../../dist/test/support/traffic-fixture.js';

test('L32 the published sdk resumes real ingestion when the server token refills', database, async t => {
  const server = await trafficFixture(t, {eventsPerMin:1});
  let elapsed = 0;
  init({endpoint:server.base, apiKey:server.key, process:new EventEmitter(), dedupeWindowMs:0, clock:() => elapsed});
  t.after(close);
  for (let i = 0; i < 3; i++) await captureException('checkout failed');
  assert.equal(getStats().sent, 1);
  assert.equal(getStats().failed, 1);
  assert.equal(getStats().droppedThrottled, 1);
  elapsed += 60000; server.advance(60000);
  await captureException('checkout failed');
  assert.equal(getStats().sent, 2);
  assert.deepEqual((await server.db.query('SELECT event_count FROM incidents')).rows, [{event_count:2}]);
});
