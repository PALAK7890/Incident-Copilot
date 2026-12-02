import assert from 'node:assert/strict';
import test from 'node:test';
import { runAnalysisOnce } from '../src/analysis/worker.js';
import { incidentFixture } from './support/incident-fixture.js';

test('new events and shortlisted commit text are redacted before storage', {
  skip: !process.env.DATABASE_URL,
}, async (t) => {
  const { db, project, request, detail } = await incidentFixture(t);
  const key = await project();
  const response = await request('/events', key, 'POST', {
    message: 'Checkout failed ' + key, stackTrace: 'Error: ' + key + '\n at pay (src/pay.js:42:2)',
    environment: 'token=sample-secret', release: key,
  });
  assert.equal(response.status, 201);
  const { incidentId: id } = await response.json();
  assert.ok(id);
  await runAnalysisOnce({ db, github: {
    async listCommits() { return [{ sha: 'abc' }]; },
    async getCommit() { return {
      sha: 'abc', message: 'Included ' + key, author: 'token=' + key, committedAt: null, htmlUrl: null,
      files: [{ filename: 'src/pay.ts', status: 'modified' }],
    }; },
  } });
  const stored = await db.query('SELECT * FROM events WHERE incident_id = $1', [id]);
  assert.equal(stored.rows[0].environment, "token=[REDACTED]");
  const incident = await detail(key, id);
  assert.equal(incident.suspects[0].message, 'Included [REDACTED]');
  assert.equal(incident.message, 'Checkout failed [REDACTED]');
  assert.ok(!JSON.stringify([stored.rows, incident]).includes(key));
});
