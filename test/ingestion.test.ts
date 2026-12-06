import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { unlimited } from './support/incident-fixture.js';
import { createApp } from '../src/app.js';
import { connect } from '../src/db.js';
import { createKey, hashKey } from '../src/keys.js';

test('ingests concurrent events, isolates projects, and opens a new incident after resolution', {
  skip: !process.env.DATABASE_URL && 'Set DATABASE_URL and run the migration to test ingestion',
}, async () => {
  const pool = connect();
  const server = createApp(pool, undefined, {limits: unlimited}).listen(0, '127.0.0.1');
  const keys = [createKey(), createKey()];
  const auth = (key = keys[0]) => ({
    authorization: `Bearer ${key}`,
    'content-type': 'application/json',
  });
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}`;
    for (const key of keys) {
      await pool.query('INSERT INTO projects (name, api_key_hash) VALUES ($1, $2)', ['Integration test', hashKey(key)]);
    }

    const ingest = (key?: string) => fetch(url + '/events', {
      method: 'POST',
      headers: auth(key),
      body: JSON.stringify({
        message: 'Payment failed for order 123',
        stackTrace: 'TypeError: Payment failed for order 123\n at pay (/srv/src/payment.js:42:7)',
      }),
    });
    assert.equal((await fetch(url + '/incidents')).status, 401);
    assert.equal((await fetch(url + '/events', {
      method: 'POST', headers: auth(), body: '{}',
    })).status, 400);
    const responses = await Promise.all(Array.from({ length: 8 }, () => ingest()));
    const events = await Promise.all(responses.map(async (response) => {
      assert.equal(response.status, 201);
      return response.json();
    }));
    const incidentId = events[0].incidentId;
    assert.ok(events.every((event) => event.incidentId === incidentId));
    assert.equal(new Set(events.map((event) => event.eventId)).size, 8);
    const path = `${url}/incidents/${incidentId}`;
    const detail = await (await fetch(path, { headers: auth() })).json();
    assert.equal(detail.eventCount, 8);
    assert.deepEqual(detail.latestEvent.frames, [{
      file: 'src/payment.js', functionName: 'pay', line: 42, column: 7,
    }]);
    assert.equal((await fetch(path, { headers: auth(keys[1]) })).status, 404);
    const otherProject = await (await ingest(keys[1])).json();
    assert.notEqual(otherProject.incidentId, incidentId);

    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetch(path + '/resolve', { method: 'POST', headers: auth() });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).status, 'resolved');
    }
    const recurrence = await (await ingest()).json();
    assert.notEqual(recurrence.incidentId, incidentId);
    assert.equal(recurrence.eventCount, 1);
    const feed = await (await fetch(url + '/incidents?status=open', { headers: auth() })).json();
    assert.deepEqual(feed.incidents.map((incident: { id: string }) => incident.id), [recurrence.incidentId]);
  } finally {
    try {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      const hashes = keys.map(hashKey);
      for (const table of ['events', 'incidents']) {
        await pool.query(`DELETE FROM ${table} WHERE project_id IN (
          SELECT id FROM projects WHERE api_key_hash = ANY($1)
        )`, [hashes]);
      }
      await pool.query('DELETE FROM projects WHERE api_key_hash = ANY($1)', [hashes]);
    } finally {
      await pool.end();
    }
  }
});
