import assert from 'node:assert/strict';
import test from 'node:test';
import { runPostmortemOnce } from '../src/postmortem/generate.js';
import { renderMarkdown } from '../src/postmortem/markdown.js';
import { GitHubError } from '../src/github/error.js';
import { database, expectError, pmFixture, prose } from './support/postmortem-fixture.js';

test('P29 optimistic edits retain timeline, redact text and reject stale or busy writes',database,async t => {
  const f=await pmFixture(t),id=await f.incident(); const first=await f.ready(id);
  const body={content:{...prose,summary:'Reviewed',actionItems:[{title:'Check',owner:'ghp_'+'a'.repeat(36),priority:'high'}]},expectedVersion:1};
  const saved=await f.pm(id,'PUT',body); assert.equal(saved.status,200);
  const d=await saved.json(); assert.equal(d.edited,true); assert.equal(d.version,2); assert.equal(d.content.summary,'Reviewed');
  assert.equal(d.content.actionItems[0].owner,'[REDACTED]'); assert.deepEqual(d.content.timeline,first.content.timeline);
  assert.equal((await expectError(await f.pm(id,'PUT',body),409,'version_conflict')).currentVersion,2);
  const ahead = {...body, expectedVersion: Number.MAX_SAFE_INTEGER};
  assert.equal((await expectError(await f.pm(id,'PUT',ahead),409,'version_conflict')).currentVersion,2);
  await expectError(await f.pm(id,'PUT',{...body,content:{...prose,timeline:[]}}),400,'invalid_request');
  await f.pm(id,'POST',{overwrite:true}); await expectError(await f.pm(id,'PUT',body),409,'not_ready');
  await f.db.query("UPDATE postmortems SET status='running' WHERE incident_id=$1",[id]);
  await expectError(await f.pm(id,'PUT',body),409,'not_ready');
});
test('P30 overwriting an edited model draft needs confirmation and bypasses the old cache',database,async t => {
  const f=await pmFixture(t),id=await f.incident(); await f.ready(id);
  await f.pm(id,'PUT',{content:{...prose,summary:'Manual change'},expectedVersion:1});
  await expectError(await f.pm(id,'POST'),409,'edited');
  assert.equal((await f.pm(id,'POST',{overwrite:true})).status,202); let calls=0;
  await runPostmortemOnce({...f.deps,llm:{complete:async()=>{calls++;return JSON.stringify(prose);}}});
  const d=await f.draft(id); assert.equal(calls,1); assert.equal(d.edited,false); assert.equal(d.version,3);
  assert.equal(d.content.summary,prose.summary);
});
test('P31 export uses the saved markdown and an incident specific attachment name',database,async t => {
  const f=await pmFixture(t),id=await f.incident({title:'@alice'});
  const get=()=>f.pm(id,'GET',undefined,f.key,'.md');
  await expectError(await get(),404,'no_postmortem'); await f.pm(id,'POST');
  await expectError(await get(),404,'no_postmortem'); await runPostmortemOnce(f.deps);
  const d=await f.draft(id),r=await get();
  assert.match(r.headers.get('content-type')!,/^text\/markdown; charset=utf-8$/);
  assert.ok(r.headers.get('content-disposition')!.includes('incident-'+id+'-postmortem.md'));
  assert.equal(await r.text(),renderMarkdown(d.content,{incidentTitle:'@alice',projectName:'Incident test',generatedBy:'llm',neutralize:false}));
});
test('P32 publishing requires exact confirmation, issues credentials, a repository and a ready draft',database,async t => {
  const f=await pmFixture(t),id=await f.incident();
  for (const b of [undefined,{confirm:false},{confirm:true,extra:1}])
    await expectError(await f.pm(id,'POST',b,f.key,'/issues'),400,'invalid_request');
  await expectError(await f.pm(id,'POST',{confirm:true},f.key,'/issues'),409,'issues_not_configured');
  const enabled=await pmFixture(t,{createIssue:async()=>{throw new Error('unexpected call');}});
  const other=await enabled.project(null),otherId=await enabled.incident({owner:other});
  await expectError(await enabled.pm(otherId,'POST',{confirm:true},other,'/issues'),409,'no_github_repo');
  const pending=await enabled.incident(); await enabled.pm(pending,'POST');
  await expectError(await enabled.pm(pending,'POST',{confirm:true},enabled.key,'/issues'),409,'not_ready');
});
const url='https://github.com/owner/repo/issues/9';
test('P33 confirmed publication uses the project repository and redacted mention-safe text',database,async t => {
  const calls:{repo:string;title:string;body:string}[]=[];
  const f=await pmFixture(t,{createIssue:async(repo,payload)=>{calls.push({repo,...payload});return {number:9,htmlUrl:url};}});
  const id=await f.incident({title:'Failed'}); await f.ready(id);
  await f.pm(id,'PUT',{expectedVersion:1,content:{...prose,summary:'Ping @alice ghp_'+'a'.repeat(36)}});
  assert.equal(calls.length,0);
  const r=await f.pm(id,'POST',{confirm:true},f.key,'/issues'); assert.equal(r.status,201);
  assert.deepEqual(await r.json(),{url,number:9}); assert.deepEqual((await f.draft(id)).githubIssue,{url,number:9});
  assert.equal(calls[0]?.repo,'owner/repo'); assert.equal(calls[0]?.title,'Postmortem: Failed');
  assert.ok(calls[0]?.body.includes('Ping @\u200balice [REDACTED]'));
});
test('P34 simultaneous requests only open one issue and repeat calls return its url',database,async t => {
  let release!:()=>void,entered!:()=>void,calls=0;
  const started=new Promise<void>(r=>{entered=r;}), wait=new Promise<void>(r=>{release=r;});
  const f=await pmFixture(t,{createIssue:async()=>{calls++;entered();await wait;return {number:9,htmlUrl:url};}});
  const id=await f.incident(); await f.ready(id);
  const post=()=>f.pm(id,'POST',{confirm:true},f.key,'/issues'), first=post();
  try { await started; await expectError(await post(),409,'in_progress'); } finally {release();}
  assert.equal((await first).status,201);
  assert.equal((await expectError(await post(),409,'already_created')).url,url); assert.equal(calls,1);
});
test('P35 provider failures release the lock and return only mapped codes',database,async t => {
  let failure: GitHubError | null=new GitHubError('forbidden');
  const f=await pmFixture(t,{createIssue:async()=>{if(failure) throw Object.assign(failure,{body:'hidden-provider-secret'});return {number:9,htmlUrl:url};}});
  const id=await f.incident(); await f.ready(id); const post=()=>f.pm(id,'POST',{confirm:true},f.key,'/issues');
  for (const [code,status,reason] of [['forbidden',502,'github_forbidden'],['unauthorized',502,'github_unauthorized'],
    ['not_found',502,'github_repo_not_found'],['rate_limited',503,'github_rate_limited'],['http_error',502,'github_error']] as const) {
    failure=new GitHubError(code); await expectError(await post(),status,reason);
    const stored=(await f.db.query('SELECT * FROM postmortems')).rows[0];
    assert.equal(stored.issue_lock_at,null); assert.ok(!JSON.stringify(stored).includes('hidden-provider-secret'));
  }
  failure=null; assert.equal((await post()).status,201);
});
test('P36 detail exposes the current draft state alongside existing incident fields',database,async t => {
  const f=await pmFixture(t),id=await f.incident(); const first=await f.detail(f.key,id);
  assert.equal(first.postmortemStatus,null); assert.equal(first.githubRepo,'owner/repo');
  assert.ok(first.latestEvent); assert.ok(Array.isArray(first.suspects));
  await f.ready(id); assert.deepEqual(await f.detail(f.key,id),{...first,postmortemStatus:'draft'});
});
