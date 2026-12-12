import assert from 'node:assert/strict';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import { incidentFixture, unlimited } from './support/incident-fixture.js';
import { createApp } from '../src/app.js';
import { connect } from '../src/db.js';
import { createKey, hashKey } from '../src/keys.js';

const database = {
  skip: !process.env.DATABASE_URL && 'Set DATABASE_URL and run the migration to test ingestion',
};

async function setupDetail(t: TestContext, repo: string | null = 'owner/payments') {
  const f = await incidentFixture(t);
  const key = await f.project(repo);
  async function send(metadata: {release?: string; environment?: string} = {}) {
    const response = await f.request('/events', key, 'POST', {
      message: 'Payment failed',
      stackTrace: 'Error: Payment failed\n at pay (src/payment.js:42:7)',
      ...metadata,
    });
    assert.equal(response.status, 201);
    return response.json() as Promise<{incidentId: string; eventId: string}>;
  }
  return {...f, key, send};
}

test('detail returns the project repository and the event release and environment', database, async t => {
  const f = await setupDetail(t);
  const {incidentId, eventId} = await f.send({release: 'abc1234', environment: 'staging'});
  const {githubRepo, latestEvent} = await f.detail(f.key, incidentId);
  assert.equal(githubRepo, 'owner/payments');
  assert.equal(latestEvent.id, eventId);
  assert.equal(latestEvent.release, 'abc1234');
  assert.equal(latestEvent.environment, 'staging');
});

test('detail returns explicit nulls for missing deployment metadata and repository', database, async t => {
  const f = await setupDetail(t, null);
  const {incidentId} = await f.send();
  const {githubRepo, latestEvent} = await f.detail(f.key, incidentId);
  assert.equal(githubRepo, null);
  assert.equal(latestEvent.release, null);
  assert.equal(latestEvent.environment, null);
});

test('detail uses only the latest grouped event, including when it omits metadata', database, async t => {
  const f = await setupDetail(t);
  const first = await f.send({release: 'abc1234', environment: 'staging'});
  const next = await f.send({release: 'def5678', environment: 'production'});
  assert.equal(next.incidentId, first.incidentId);
  const {latestEvent} = await f.detail(f.key, first.incidentId);
  assert.equal(latestEvent.id, next.eventId);
  assert.equal(latestEvent.release, 'def5678');
  assert.equal(latestEvent.environment, 'production');
  const last = await f.send();
  const detail = await f.detail(f.key, first.incidentId);
  assert.equal(detail.latestEvent.id, last.eventId);
  assert.equal(detail.latestEvent.release, null);
  assert.equal(detail.latestEvent.environment, null);
});

test('another project cannot retrieve an incident or its deployment metadata', database, async t => {
  const f = await setupDetail(t);
  const {incidentId} = await f.send({release: 'abc1234', environment: 'staging'});
  const response = await f.request('/incidents/' + incidentId, await f.project('other/repo'));
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {error: 'Incident not found'});
});

test('ingests concurrent events, isolates projects, and opens a new incident after resolution', database, async () => {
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
