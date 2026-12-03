import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { close, flush, getStats } from 'incident-copilot-sdk';
import { incidentFixture } from '../../dist/test/support/incident-fixture.js';
import { createApp } from '../src/app.js';
import { listen } from './support/listen.js';

const database = { skip: !process.env.DATABASE_URL && 'Set DATABASE_URL to exercise SDK ingestion against PostgreSQL' };

async function fixture(t) {
  const backend = await incidentFixture(t);
  const apiKey = await backend.project();
  t.after(close);
  return {
    async hit(bug, count, sdkOptions) {
      const app = createApp({ bug, sdkConfig: {
        apiKey, endpoint: backend.base, release: 'demo-build', environment: 'integration',
        process: new EventEmitter(), ...sdkOptions,
      } });
      const { base, stop } = await listen(app);
      try {
        for (let hit = 0; hit < count; hit++) {
          const response = await fetch(base + '/orders/1');
          assert.equal(response.status, 500);
          await response.json();
        }
        await flush();
        assert.equal(getStats().failed, 0);
      } finally {
        await stop();
      }
    },
    async incidents() {
      const response = await backend.request('/incidents', apiKey);
      assert.equal(response.status, 200);
      return (await response.json()).incidents;
    },
  };
}

test('J20 three undeduplicated demo failures form one incident with count three', database, async t => {
  const f = await fixture(t);
  await f.hit('null-deref', 3, { dedupeWindowMs: 0 });
  const incidents = await f.incidents();
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].eventCount, 3);
  assert.match(incidents[0].message, /^TypeError/);
  assert.equal(getStats().sent, 3);
});

test('J21 different demo bugs open separate fingerprints', database, async t => {
  const f = await fixture(t);
  await f.hit('null-deref', 1);
  await f.hit('not-a-function', 1);
  const incidents = await f.incidents();
  assert.equal(incidents.length, 2);
  assert.equal(new Set(incidents.map(i => i.fingerprint)).size, 2);
});

test('J22 default dedupe suppresses two repeated reports at the source', database, async t => {
  const f = await fixture(t);
  await f.hit('null-deref', 3);
  const incidents = await f.incidents();
  assert.equal(incidents.length, 1);
  assert.equal(incidents[0].eventCount, 1);
  assert.equal(getStats().sent, 1);
  assert.equal(getStats().droppedDedupe, 2);
});
