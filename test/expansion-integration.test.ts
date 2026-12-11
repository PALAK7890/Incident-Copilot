import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {analysisConfig} from '../src/analysis/config.js';
import {analyzeIncident} from '../src/analysis/service.js';
import {seedDemo} from '../src/demo/seed.js';
import type {GitHubCommit, GitHubSource} from '../src/github/types.js';
import {localEmbedder} from '../src/memory/embeddingClient.js';
import {embedIncident} from '../src/memory/worker.js';
import {rankIncident} from '../src/ranking/service.js';
import {pruneOnce} from '../src/retention/prune.js';
import {incidentFixture} from './support/incident-fixture.js';

const database = {skip: !process.env.DATABASE_URL && 'PostgreSQL is required for shortlist integration'};
const config = analysisConfig({});
const migration = '012_suspect_nomination.sql';

test('R15 existing demo suspects migrate to stack_match and migration can be reapplied', database, async t => {
  const {db} = await incidentFixture(t, async (name, pool) => {
    if (name === migration) await seedDemo(pool,{name:'Existing demo'});
  });
  const read = async () => (await db.query('SELECT id, nomination FROM suspects ORDER BY id')).rows;
  const before = await read();
  assert.ok(before.length > 0 && before.every(s => s.nomination === 'stack_match'));
  await db.query(await readFile('db/' + migration,'utf8'));
  assert.deepEqual(await read(), before);
  await assert.rejects(db.query("UPDATE suspects SET nomination='unknown'"), {code:'23514'});
});

test('expanded suspects through the incident API and both analysis stages', database, async t => {
  const {db,project,request,detail} = await incidentFixture(t);
  const key = await project();
  const makeCommit = (sha: string, filename: string): GitHubCommit => ({
    sha, files:[{filename,status:'modified',patch:'@@ -1 +1 @@\n-old\n+new'}], message:filename,
    author:null, committedAt:'2026-04-01T00:00:00Z',htmlUrl:null,
  });
  const stack = makeCommit('a'.repeat(40),'src/app.ts');
  const dep = makeCommit('b'.repeat(40),'package.json');
  const setting = makeCommit('c'.repeat(40),'config/default.json');
  let changes = [stack,dep,setting];
  const fetched: string[] = [];
  const github: GitHubSource = {
    async listCommits() {return changes;},
    async getCommit(_repo,sha) {
      fetched.push(sha);
      const value=changes.find(c => c.sha === sha);
      assert.ok(value);
      return value;
    },
  };
  async function incident(title: string, extraFrames = '') {
    const trace = 'Error: ' + title + '\n at parse (/opt/node_modules/lib/index.js:4:1)\n' +
      extraFrames + ' at app (src/app.ts:55:2)';
    const response = await request('/events',key,'POST',{message:title,stackTrace:trace});
    assert.equal(response.status,201);
    const {incidentId} = await response.json();
    await analyzeIncident(incidentId,{db,github,config});
    return incidentId as string;
  }
  const id = await incident('Dependency error');
  const result = await detail(key,id);
  await t.test('R16 detail includes the reason and evidence for every nomination', () => {
    assert.deepEqual(result.suspects.map((s: {nomination:string}) => s.nomination),['stack_match','risk_file','risk_file']);
    assert.equal(result.suspects[0].evidence[0].matchedRepoPath,'src/app.ts');
    assert.deepEqual(result.suspects[1].evidence,[{reason:'dependency_manifest',files:['package.json']}]);
    assert.deepEqual(result.suspects[2].evidence,[{reason:'config_file',files:['config/default.json']}]);
  });
  await t.test('R17 a dependency frame nominates the manifest at 0.10 using the fetched window', () => {
    assert.equal(result.suspects[1].commitSha,dep.sha);
    assert.equal(result.suspects[1].score,0.10);
    assert.deepEqual(fetched.sort(),changes.map(c=>c.sha).sort());
  });
  await t.test('R18 a configuration-only candidate receives 0.05', () => {
    assert.equal(result.suspects[2].commitSha,setting.sha);
    assert.equal(result.suspects[2].deterministicScore,0.05);
  });
  await t.test('R19 the tenth frame still outranks the dependency nomination in stage one', async () => {
    const extra = Array.from({length:9},(_,i) => ' at handler (src/layer' + i + '.ts:1:2)\n').join('');
    const weak = await detail(key,await incident('Deep trace',extra));
    assert.deepEqual(weak.suspects.map((s: {score:number}) => s.score),[0.04,0.10,0.05]);
  });
  await t.test('R20 model confidence can promote the dependency above a stack match', async () => {
    await embedIncident(id,{db,embedder:localEmbedder});
    await rankIncident(id,{db,github,config,llm:{async complete(prompt) {
      assert.ok(prompt.user.includes('nomination="risk_file"'));
      return JSON.stringify({summary:'Library behavior changed',suspects:[
        {commitSha:dep.sha,confidence:0.9,reasoning:'Dependency semantics changed',citations:[]},
        {commitSha:stack.sha,confidence:0.1,reasoning:'Unrelated source edit',citations:[]},
      ]});
    }}});
    const reviewed = await detail(key,id);
    assert.equal(reviewed.llmStatus,'done');
    assert.deepEqual(reviewed.suspects.slice(0,2).map((s: {commitSha:string;finalScore:number}) => [s.commitSha,s.finalScore]),
      [[dep.sha,0.58],[stack.sha,0.22]]);
  });
  await t.test('R21 reanalysis replaces obsolete nominations and deduplicates the new shortlist', async () => {
    changes = [dep,dep,stack,makeCommit('d'.repeat(40),'app.yaml')];
    assert.equal((await request('/incidents/'+id+'/analyze',key,'POST')).status,202);
    await analyzeIncident(id,{db,github,config});
    const fresh = await detail(key,id);
    assert.deepEqual(fresh.suspects.map((s:{commitSha:string})=>s.commitSha),[stack.sha,dep.sha,changes[3]!.sha]);
    assert.ok(fresh.suspects.every((s:{finalScore:number|null})=>s.finalScore === null));
  });
  await t.test('R22 expanded incident detail and reanalysis respect auth, project isolation and running jobs', async () => {
    assert.equal((await request('/incidents/'+id,'invalid')).status,401);
    assert.equal((await request('/incidents/'+id,await project())).status,404);
    await db.query("UPDATE incidents SET analysis_status='running' WHERE id=$1",[id]);
    assert.equal((await request('/incidents/'+id+'/analyze',key,'POST')).status,409);
  });
  await t.test('R36 retention preserves risk evidence and seeded projects remain idempotent', async () => {
    const before = (await detail(key,id)).suspects;
    await request('/incidents/'+id+'/resolve',key,'POST',{note:'Rolled back the dependency'});
    await db.query("UPDATE incidents SET resolved_at=now()-interval '1 year' WHERE id=$1",[id]);
    await pruneOnce({db,days:7});
    assert.deepEqual((await detail(key,id)).suspects,before);
    const demo=await seedDemo(db,{name:'Expansion test demo'});
    assert.ok(demo.inserted > 0);
    assert.equal((await seedDemo(db,{id:demo.projectId})).inserted,0);
  });
});
