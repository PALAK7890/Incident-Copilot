import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { type TestContext } from 'node:test';
import { analysisConfig } from '../src/analysis/config.js';
import { startWorker } from '../src/analysis/worker.js';
import { EmbeddingError, localEmbedder } from '../src/memory/embeddingClient.js';
import { claimNextForEmbedding, embedIncident, runEmbeddingOnce } from '../src/memory/worker.js';
import { buildEmbeddingText, embeddingKey } from '../src/memory/vector.js';
import { incidentFixture } from './support/incident-fixture.js';

const pg = {skip: !process.env.DATABASE_URL};
async function fixture(t: TestContext) {
  const app = await incidentFixture(t);
  const key = await app.project();
  async function ingest(message: string, keyOverride = key) {
    const result = await app.request('/events', keyOverride, 'POST', { message });
    assert.equal(result.status,201);
    return String((await result.json()).incidentId);
  }
  const resolve = (id: string, body?: object, owner = key) => app.request('/incidents/' + id + '/resolve', owner, 'POST', body);
  return {...app, key, ingest, resolve, deps:{db: app.db, embedder: localEmbedder}};
}

test('M17 migrate existing incidents and safely reapply the cosine index migration', pg, async t => {
  const name = '006_incident_memory.sql';
  const {db} = await incidentFixture(t, async (file, db) => {
    if (file !== name) return;
    await db.query(`WITH p AS (INSERT INTO projects (name,api_key_hash) VALUES ('legacy','legacy') RETURNING id)
      INSERT INTO incidents (project_id,fingerprint,message,first_seen,last_seen,event_count)
      SELECT id,'old','legacy failure',now(),now(),1 FROM p`);
  });
  const before = await db.query('SELECT * FROM incidents');
  assert.equal(before.rows[0].embed_status,'pending');
  for (const col of ['resolved_at','resolution_note','fix_commit_sha']) assert.equal(before.rows[0][col],null);
  const index = await db.query("SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname='incidents_embedding_cosine'");
  assert.match(index.rows[0].indexdef,/USING hnsw .*vector_cosine_ops/);
  await db.query(await readFile('db/' + name,'utf8'));
  assert.deepEqual((await db.query('SELECT * FROM incidents')).rows,before.rows);
});
test('M18 resolve accepts optional redacted evidence within its project', pg, async t => {
  const f = await fixture(t), id = await f.ingest('reset');
  assert.equal((await f.resolve(id,{note:'long'.repeat(251)})).status,400);
  assert.equal((await f.resolve(id,{fixCommitSha:'bad'})).status,400);
  assert.equal((await f.resolve(id,{},await f.project())).status,404);
  const unparsed = await fetch(f.base + '/incidents/' + id + '/resolve', {method:'POST',
    headers:{authorization:'Bearer ' + f.key,'content-type':'text/plain'},body:'unparsed note'});
  assert.equal(unparsed.status,400);
  assert.equal((await f.detail(f.key,id)).status,'open');
  const empty = await f.resolve(id);
  assert.equal(empty.status,200);
  assert.equal((await empty.json()).status,'resolved');
  const before = await f.detail(f.key,id);
  assert.ok(before.resolvedAt); assert.equal(before.resolutionNote,null);
  const secret = 'ghp_' + 'z'.repeat(36);
  assert.equal((await f.resolve(id,{note:'Removed ' + secret,fixCommitSha:'ABCD123'})).status,200);
  const after = await f.detail(f.key,id);
  assert.equal(after.resolutionNote,'Removed [REDACTED]'); assert.equal(after.fixCommitSha,'abcd123');
  assert.ok(Date.parse(after.resolvedAt) >= Date.parse(before.resolvedAt));
});
test('M19 store vector model input hash and completion atomically', pg, async t => {
  const f = await fixture(t), id = await f.ingest('Queue 42');
  await embedIncident(id,f.deps);
  const {rows:[row]} = await f.db.query('SELECT *,vector_dims(embedding) AS dims FROM incidents WHERE id=$1',[id]);
  assert.equal(row.dims,1536); assert.equal(row.embed_model,localEmbedder.model);
  assert.equal(row.embed_status,'done'); assert.ok(row.embedded_at); assert.equal(row.embed_error,null);
  assert.equal(row.embed_input_hash,embeddingKey(localEmbedder.model,buildEmbeddingText({errorType:'',message:'Queue 42',frames:[]})));
});
test('M20 cache avoids embedding an identical input and invalidates a changed model', pg, async t => {
  const f = await fixture(t), id = await f.ingest('cache');
  let calls = 0;
  const embedder = {model:'first',async embed(s: string) {calls++;return localEmbedder.embed(s);}};
  await embedIncident(id,{db:f.db,embedder});
  assert.equal((await f.request('/incidents/' + id + '/analyze', f.key,'POST')).status,202);
  assert.equal((await f.detail(f.key,id)).embeddingStatus,'pending');
  await runEmbeddingOnce({db:f.db,embedder}); assert.equal(calls,1);
  await embedIncident(id,{db:f.db,embedder:{...embedder,model:'replacement'}}); assert.equal(calls,2);
});
test('M21 store only a sanitized failure code on embedding errors', pg, async t => {
  const f = await fixture(t), id = await f.ingest('provider failure');
  const secret = 'private-provider-key';
  await embedIncident(id,{db:f.db,embedder:{model:'external', async embed() {
    throw Object.assign(new EmbeddingError('unauthorized'),{detail:secret});
  }}});
  const {rows:[row]} = await f.db.query('SELECT * FROM incidents WHERE id=$1',[id]);
  assert.equal(row.embed_status,'failed'); assert.equal(row.embed_error,'unauthorized');
  for (const col of ['embedding','embed_model','embedded_at','embed_input_hash']) assert.equal(row[col],null);
  assert.ok(!JSON.stringify(row).includes(secret));
});
test('M22 concurrent claims, expiry, running conflicts and stale-write fencing', pg, async t => {
  const f = await fixture(t), id = await f.ingest('lease');
  const claims = (await Promise.all([claimNextForEmbedding(f.db),claimNextForEmbedding(f.db)])).filter(v => v !== null);
  assert.equal(claims.length,1);
  assert.equal((await f.request('/incidents/' + id + '/analyze',f.key,'POST')).status,409);
  let started!: () => void, finish!: (v:number[]) => void;
  const start = new Promise<void>(resolve => {started=resolve;});
  const blocked = embedIncident(id,{db:f.db,embedder:{model:'stale', embed() {
    started(); return new Promise(resolve => {finish=resolve;});
  }}},claims[0]!.worker_token);
  await start;
  await f.db.query("UPDATE incidents SET embed_worker_lease_until=now()-interval '1 second' WHERE id=$1",[id]);
  assert.equal(await runEmbeddingOnce(f.deps),id);
  finish(Array(1536).fill(1)); await blocked;
  const {rows:[row]} = await f.db.query('SELECT embed_model,embed_status FROM incidents WHERE id=$1',[id]);
  assert.deepEqual(row,{embed_model:localEmbedder.model,embed_status:'done'});
});
test('M23 successive ticks backfill all pending incidents once', pg, async t => {
  const f = await fixture(t);
  const ids = [await f.ingest('first'),await f.ingest('second')];
  assert.deepEqual([await runEmbeddingOnce(f.deps),await runEmbeddingOnce(f.deps)],ids);
  assert.equal(await runEmbeddingOnce(f.deps),null);
});
test('M24 worker schedules local embeddings independently with no github or llm client', pg, async t => {
  const f = await fixture(t), id = await f.ingest('offline worker');
  t.mock.timers.enable({apis:['setInterval']});
  const stop = startWorker({...f.deps, config:{...analysisConfig({}),pollMs:10}});
  t.mock.timers.tick(10);
  await stop(); t.mock.timers.reset();
  const row = await f.detail(f.key,id);
  assert.equal(row.embeddingStatus,'done'); assert.equal(row.analysisStatus,'pending'); assert.equal(row.llmStatus,'pending');
});
