import { runEmbeddingOnce } from '../src/memory/worker.js';
import { localEmbedder } from '../src/memory/embeddingClient.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { claimNextIncident } from '../src/analysis/state.js';
import { failAnalysis, saveSuspects } from '../src/analysis/store.js';
import { claimNextForRanking, finishWithoutRanking } from '../src/ranking/state.js';
import { saveRanking } from '../src/ranking/store.js';
import { whileClaimed } from '../src/worker-lease.js';
import { incidentFixture } from './support/incident-fixture.js';

test('both stages reclaim abandoned jobs and discard late writes from the old owner', {
  skip: !process.env.DATABASE_URL,
}, async (t) => {
  const { db, project, request, detail } = await incidentFixture(t);
  const key = await project();
  const response = await request('/events', key, 'POST', { message: 'Failed' });
  assert.equal(response.status, 201);
  const { incidentId: id } = await response.json();
  const expire = () => db.query("UPDATE incidents SET worker_lease_until = now() - interval '1 second' WHERE id = $1", [id]);

  const abandoned = await claimNextIncident(db);
  assert.ok(abandoned);
  assert.equal(await claimNextIncident(db), null);
  await expire();
  const active = await claimNextIncident(db);
  assert.ok(active);
  assert.notEqual(active.worker_token, abandoned.worker_token);
  await saveSuspects(db, id, [], abandoned.worker_token);
  await failAnalysis(db, id, 'analysis_failed', abandoned.worker_token);
  assert.equal((await detail(key, id)).analysisStatus, 'running');
  await saveSuspects(db, id, [], active.worker_token);

  await runEmbeddingOnce({ db, embedder: localEmbedder });
  const oldRanking = await claimNextForRanking(db);
  assert.ok(oldRanking);
  assert.equal(await claimNextForRanking(db), null);
  await expire();
  const newRanking = await claimNextForRanking(db);
  assert.ok(newRanking);
  await saveRanking(db, id, [], 'old', { summary: 'stale', rootCause: '', suspects: [] }, oldRanking.worker_token);
  await finishWithoutRanking(db, id, 'failed', 'internal_error', oldRanking.worker_token);
  const running = await detail(key, id);
  assert.equal(running.llmStatus, 'running');
  assert.equal(running.llmSummary, null);
  await finishWithoutRanking(db, id, 'skipped', undefined, newRanking.worker_token);
  assert.equal((await detail(key, id)).llmStatus, 'skipped');
});

test('a long-running claim renews and a failed replacement rolls back its status and suspects', {
  skip: !process.env.DATABASE_URL,
}, async (t) => {
  const { db, project, request, detail } = await incidentFixture(t);
  const key = await project();
  const ingested = await request('/events', key, 'POST', { message: 'Checkout failed' });
  const { incidentId: id } = await ingested.json();
  const claim = await claimNextIncident(db);
  assert.ok(claim);
  await db.query('UPDATE incidents SET worker_lease_until = now() WHERE id = $1', [id]);
  t.mock.timers.enable({ apis: ['setInterval'] });
  await whileClaimed(db, claim.worker_token, id, async () => { t.mock.timers.tick(20_000); });
  t.mock.timers.reset();
  assert.equal(await claimNextIncident(db), null);

  const suspect = {
    sha: 'example', rank: 1, score: 1, message: 'checkout', author: null, committedAt: null, htmlUrl: null, evidence: [],
  };
  await saveSuspects(db, id, [suspect], claim.worker_token);
  assert.equal((await request('/incidents/' + id + '/analyze', key, 'POST')).status, 202);
  const retry = await claimNextIncident(db);
  assert.ok(retry);
  const before = await detail(key, id);
  const replacement = { ...suspect, sha: 'new' };
  await assert.rejects(saveSuspects(db, id, [replacement, replacement], retry.worker_token), { code: '23505' });
  const after = await detail(key, id);
  assert.deepEqual(after.suspects, before.suspects);
  assert.equal(after.analysisStatus, 'running');
  await saveSuspects(db, id, [replacement], retry.worker_token);
  assert.equal((await detail(key, id)).suspects[0].commitSha, 'new');
});
