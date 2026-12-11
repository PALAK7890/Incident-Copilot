import assert from 'node:assert/strict';
import test, {type TestContext} from 'node:test';
import { analyzeIncident } from '../src/analysis/service.js';
import { analysisConfig } from '../src/analysis/config.js';
import { startWorker } from '../src/analysis/worker.js';
import { localEmbedder } from '../src/memory/embeddingClient.js';
import { embedIncident } from '../src/memory/worker.js';
import { pruneOnce } from '../src/retention/prune.js';
import { retentionTask, runRetentionPass } from '../src/retention/schedule.js';
import { database, pmFixture } from './support/postmortem-fixture.js';

const clock = () => new Date('2026-04-01T12:00:00Z');
const day = 86400000;

async function fixture(t: TestContext, count = 5) {
  const f = await pmFixture(t);
  const id = await f.incident({title:'Payment failed'});
  await f.db.query("UPDATE incidents SET resolved_at='2025-01-01', event_count=$2 WHERE id=$1", [id,count]);
  await f.db.query(`INSERT INTO events (project_id,incident_id,fingerprint,message,stack_trace,frames,release,created_at)
    SELECT project_id,incident_id,fingerprint,message,stack_trace,frames,release,created_at FROM events,
    generate_series(1,$2::int) WHERE incident_id=$1`, [id,count-1]);
  const samples = async () => (await f.db.query(
    'SELECT id FROM events WHERE incident_id=$1 ORDER BY created_at DESC,id DESC', [id])).rows.map(row => row.id);
  const deps = {db:f.db, days:90, clock};
  return {...f, id, samples, deps};
}

test('H1 retention keeps exactly the newest sample and preserves all incident memory',database,async t => {
  const f=await fixture(t);
  const samples=await f.samples(); assert.equal(samples.length,5);
  await embedIncident(f.id,{db:f.db,embedder:localEmbedder});
  await f.db.query("INSERT INTO suspects(incident_id,rank,commit_sha,score,message,evidence) VALUES($1,1,'abc1234',.4,'fix','[]')",[f.id]);
  await f.ready(f.id);
  const memory=async()=>Promise.all(['incidents','suspects','postmortems'].map(async table=>(await f.db.query('SELECT * FROM '+table)).rows));
  const before=await memory();
  assert.ok(before[0]?.[0].embedding); assert.ok(before[0]?.[0].resolution_note); assert.ok(before[0]?.[0].fix_commit_sha);
  assert.deepEqual(await pruneOnce(f.deps),{eventsDeleted:4,usageRowsDeleted:0,more:false});
  assert.deepEqual(await f.samples(),samples.slice(0,1)); assert.deepEqual(await memory(),before);
});

test('H2 recent, undated and exact-window resolutions keep their samples',database,async t => {
  const f=await fixture(t);
  for (const date of [clock(),null,new Date(+clock()-90*day)]) {
    await f.db.query('UPDATE incidents SET resolved_at=$1 WHERE id=$2',[date,f.id]);
    assert.equal((await pruneOnce(f.deps)).eventsDeleted,0);
    assert.equal((await f.samples()).length,5);
  }
});
test('H3 retention skips active incidents including investigating incidents',database,async t => {
  const f=await fixture(t);
  for (const status of ['open','investigating']) {
    await f.db.query('UPDATE incidents SET status=$1 WHERE id=$2',[status,f.id]);
    assert.equal((await pruneOnce(f.deps)).eventsDeleted,0);
    assert.equal((await f.samples()).length,5);
  }
});
test('H4 zero retention disables both deletes and the scheduled pass',database,async t => {
  const f=await fixture(t);
  await f.db.query("INSERT INTO project_usage(project_id,day,events) SELECT id,'2024-01-01',1 FROM projects");
  const deps={...f.deps,days:0};
  assert.deepEqual(await pruneOnce(deps),{eventsDeleted:0,usageRowsDeleted:0,more:false});
  assert.equal(await runRetentionPass(deps),null); assert.equal((await f.samples()).length,5);
  assert.equal((await f.db.query('SELECT * FROM project_usage')).rowCount,1);
  assert.equal((await f.db.query('SELECT * FROM retention_schedule')).rowCount,0);
});
test('H5 batches report remaining work, yield and drain within a 20-batch ceiling',database,async t => {
  const f=await fixture(t,36); let yields=0;
  const options={batchSize:10,yieldBatch:async()=>{yields++;}};
  assert.deepEqual(await pruneOnce(f.deps,options),{eventsDeleted:10,usageRowsDeleted:0,more:true});
  assert.deepEqual(await runRetentionPass(f.deps,options),{eventsDeleted:25,usageRowsDeleted:0,more:false});
  assert.equal(yields,2); assert.equal((await f.samples()).length,1);
  const large=await fixture(t,22);
  assert.deepEqual(await runRetentionPass(large.deps,{batchSize:1}),{eventsDeleted:20,usageRowsDeleted:0,more:true});
  assert.equal((await large.samples()).length,2);
});
test('H6 usage cleanup uses UTC dates and preserves day 35',database,async t => {
  const f=await fixture(t);
  for(const days of [36,35,0]) await f.db.query(`INSERT INTO project_usage(project_id,day,events)
    SELECT id,($1::timestamptz AT TIME ZONE 'UTC')::date-$2::int,1 FROM projects`,[clock(),days]);
  assert.equal((await pruneOnce(f.deps)).usageRowsDeleted,1);
  const days=(await f.db.query('SELECT day::text FROM project_usage ORDER BY day')).rows.map(r=>r.day);
  assert.deepEqual(days,['2026-02-25','2026-04-01']);
});
test('H7 concurrent retention passes serialize and a failing owner releases the session lock',database,async t => {
  const f=await fixture(t,5);
  const later={...f.deps,clock:()=>new Date(+clock()+day)};
  let contender: Awaited<ReturnType<typeof runRetentionPass>> | undefined;
  const totals=await runRetentionPass(f.deps,{batchSize:2, yieldBatch:async()=>{
    contender=await runRetentionPass(later);
  }});
  assert.equal(contender,null); assert.equal(totals?.eventsDeleted,4); assert.deepEqual(await f.samples(),(await f.samples()).slice(0,1));

  const broken=await fixture(t);
  await assert.rejects(runRetentionPass(broken.deps,{batchSize:1,yieldBatch:async()=>{throw Error('interrupted');}}),/interrupted/);
  const retry=await runRetentionPass({...broken.deps,clock:later.clock});
  assert.equal(retry?.eventsDeleted,3); assert.equal((await broken.samples()).length,1);
});
test('H8 downstream analysis, embeddings, model drafts and recurrence survive pruning',database,async t => {
  const f=await fixture(t); assert.equal((await pruneOnce(f.deps)).eventsDeleted,4);
  const github={listCommits:async()=>[{sha:'abc1234'}],getCommit:async()=>({
    sha:'abc1234',files:[{filename:'src/pay.ts',status:'modified',patch:'@@ -3 +3 @@\n-old\n+new'}],
    message:'Change payment behavior',author:null,committedAt:null,htmlUrl:null})};
  await analyzeIncident(f.id,{db:f.db,github});
  await embedIncident(f.id,{db:f.db,embedder:localEmbedder});
  const draft=await f.ready(f.id); assert.equal(draft.generatedBy,'llm'); assert.equal(draft.status,'draft');
  const detail=await f.detail(f.key,f.id);
  assert.equal(detail.analysisStatus,'done'); assert.equal(detail.embeddingStatus,'done');
  assert.equal(detail.suspects[0].commitSha,'abc1234'); assert.equal(detail.eventCount,5);
  const fresh=await f.incident({title:'Payment failed',resolved:false});
  assert.notEqual(fresh,f.id); assert.equal((await f.detail(f.key,fresh)).regressionOf,f.id);
});
test('H9 the retention stage uses the injected six-hour clock and isolates worker failures',database,async t => {
  const f=await fixture(t); let now=+clock();
  const deps={...f.deps,clock:()=>new Date(now)};
  const tick=retentionTask(deps);
  await tick();
  const last=async()=>(await f.db.query('SELECT last_started_at FROM retention_schedule')).rows[0].last_started_at.getTime();
  assert.equal(await last(),now);
  now+=6*3600000-1; await tick(); await retentionTask(deps)();
  assert.equal(await last(),+clock());
  now++; await tick(); assert.equal(await last(),now);

  await f.db.query('ALTER TABLE retention_schedule RENAME COLUMN last_started_at TO disabled_test_column');
  const errors=t.mock.method(console,'error');
  t.mock.timers.enable({apis:['setInterval']});
  const stop=startWorker({db:f.db,config:{...analysisConfig({}),pollMs:1},clock:deps.clock,embedder:localEmbedder});
  t.mock.timers.tick(1); await stop();
  const failureMessage = 'Incident retention worker failed';
  const retentionErrors = errors.mock.calls.filter(({arguments: [message]}) =>
    typeof message === 'string' && message.includes(failureMessage));
  assert.deepEqual(retentionErrors.map(call => call.arguments), [[failureMessage]]);
  assert.equal((await f.detail(f.key,f.id)).embeddingStatus,'done');
});
