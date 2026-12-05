import assert from 'node:assert/strict';
import test from 'node:test';
import { findSimilar } from '../src/memory/search.js';
import { toVectorLiteral } from '../src/memory/vector.js';
import { embedIncident } from '../src/memory/worker.js';
import { EmbeddingError } from '../src/memory/embeddingClient.js';
import { incidentFixture } from './support/incident-fixture.js';

test('project-scoped memory retrieval', {skip:!process.env.DATABASE_URL}, async t => {
  const {db, project, request, detail} = await incidentFixture(t);
  const key = await project(), external = await project();
  async function ingest(message: string, owner = key) {
    return String((await (await request('/events',owner,'POST',{message})).json()).incidentId);
  }
  async function seed(message: string, cosine: number, owner = key, model = 'test-model') {
    const id = await ingest(message,owner);
    const vec = Array<number>(1536).fill(0);
    vec[0] = cosine; vec[1] = Math.sqrt(1-cosine*cosine);
    await db.query('UPDATE incidents SET embedding=$2::vector,embed_model=$3 WHERE id=$1',[id,toVectorLiteral(vec),model]);
    return id;
  }
  const current = await seed('current',1), other = await seed('other project',1,external);
  const incompatible = await seed('another model',1,key,'incompatible');
  const empty = await ingest('no vector');
  const high = await seed('high',.95), mid = await seed('middle',.8), low = await seed('low',.6);
  const projectId = (await db.query('SELECT project_id FROM incidents WHERE id=$1',[current])).rows[0].project_id;
  const lookup = (k = 5,minSimilarity = .5) => findSimilar(current,projectId,{db,k,minSimilarity});
  await t.test('M25 another project cannot contribute a semantic or fingerprint result',async () => {
    await db.query('UPDATE incidents SET fingerprint=(SELECT fingerprint FROM incidents WHERE id=$1) WHERE id=$2',[current,other]);
    assert.ok(!(await lookup()).similar.some(r => r.incidentId === other));
  });
  await t.test('M26 exclude identical vectors from a different model',async () => {
    assert.ok(!(await lookup()).similar.some(r => r.incidentId === incompatible));
  });
  await t.test('M27 exclude the query itself and unembedded semantic candidates',async () => {
    assert.ok(!(await lookup()).similar.some(r => [current,empty].includes(r.incidentId)));
  });
  await t.test('M28 pgvector cosine ordering honors minimum similarity and k',async () => {
    assert.deepEqual((await lookup()).similar.map(r => [r.incidentId,r.similarity]),[[high,.95],[mid,.8],[low,.6]]);
    assert.deepEqual((await lookup(10,.7)).similar.map(r => r.incidentId),[high,mid]);
    assert.deepEqual((await lookup(1,.5)).similar.map(r => r.incidentId),[high]);
  });
  const first = await ingest('recurrence');
  await request('/incidents/' + first + '/resolve',key,'POST',{note:'Restore the checksum',fixCommitSha:'abcd123'});
  const next = await ingest('recurrence');
  assert.notEqual(next,first);
  await embedIncident(next,{db,embedder:{model:'failing',async embed() {throw new EmbeddingError('unavailable');}}});
  await t.test('M29 recurrence survives missing vectors and a failed provider',async () => {
    const got = await detail(key,next);
    assert.equal(got.regressionOf,first);
    assert.equal(got.similar.length,1);
    assert.equal(got.similar[0].sameFingerprint,true);
  });
  await t.test('M30 detail includes live memory alongside all earlier detail fields',async () => {
    const got = await detail(key,next), past = await detail(key,first);
    assert.equal(got.embeddingStatus,'failed'); assert.equal(got.embeddingError,'unavailable');
    assert.deepEqual(got.similar,[{incidentId:first,title:'recurrence',status:'resolved',sameFingerprint:true,
      similarity:1,resolutionNote:'Restore the checksum',fixCommitSha:'abcd123',eventCount:1,
      resolvedAt:past.resolvedAt,lastSeen:past.lastSeen}]);
    for (const field of ['id','fingerprint','message','status','firstSeen','lastSeen','eventCount','analysisStatus',
      'analysisError','analyzedAt','llmStatus','llmError','llmSummary','llmRootCause','rankedAt','suspects','latestEvent']) {
      assert.ok(Object.hasOwn(got,field),field);
    }
    await request('/incidents/' + first + '/resolve',key,'POST',{note:'Rebuild checksum index'});
    assert.equal((await detail(key,next)).similar[0].resolutionNote,'Rebuild checksum index');
  });
});
