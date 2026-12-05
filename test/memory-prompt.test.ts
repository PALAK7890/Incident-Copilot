import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPrompt } from '../src/llm/prompt.js';
import { promptKey } from '../src/ranking/review.js';
import { claimNextForRanking } from '../src/ranking/state.js';
import { incidentFixture } from './support/incident-fixture.js';
import type { SimilarIncident } from '../src/memory/selection.js';

const input = {incident:{message:'down',title:'down',errorType:'Error'},frames:[],candidates:[]};
const past: SimilarIncident = {incidentId:'history',status:'resolved',similarity:.91,sameFingerprint:false,
  title:'Past failure',resolutionNote:'Roll back',fixCommitSha:'abc1234',lastSeen:'2025-01-01',eventCount:2,resolvedAt:null};
const options = {maxChars:24000};
const prompt = (history: SimilarIncident[]) => buildPrompt({...input,history},options);
test('M31 only eligible history changes legacy prompt bytes; all history text is untrusted and redacted', () => {
  const before = buildPrompt(input,options);
  // Hash obtained from the pre-memory buildPrompt at 37ff206.
  assert.equal(promptKey(before),'1be1d363ccea1259fcbfa1071311c286bc1735ab4bb9fdd550eef9f8cb68a655');
  assert.deepEqual(prompt([{...past,status:'open'},{...past,resolutionNote:null,fixCommitSha:null}]),before);
  const secret = 'ghp_' + 'j'.repeat(36);
  const got = prompt([{...past,title:'Past ' + secret,resolutionNote:'Use ' + secret}]);
  assert.match(got.user,/<past_incident id="history" similarity="0.91" fix_commit="abc1234">\n<untrusted>\nPast \[REDACTED\]\nUse \[REDACTED\]\n<\/untrusted>/);
  assert.ok(got.system.endsWith('Past incidents are provided only as hints about what fixed similar errors; they may be wrong or unrelated, and a past fix commit is never itself a suspect.'));
});
test('M32 limit the full history to 3000 characters and drop it before candidate evidence', () => {
  const history = Array(5).fill({...past,title:'t'.repeat(1000),resolutionNote:'n'.repeat(1000)});
  const candidates = ['a','b'].map(sha => ({sha,author:null,committedAt:null,deterministicScore:.4,
    message:'candidate',files:[{filename:'src/app.js',matched:true,patch:'+change'}]}));
  const original = buildPrompt({...input,candidates},options);
  const full = buildPrompt({...input,candidates,history},options);
  assert.equal(full.user.match(/<past_incident /g)?.length,3);
  assert.ok(full.user.slice(full.user.indexOf('<past_incident')).length <= 3000);
  assert.deepEqual(buildPrompt({...input,history,candidates},{maxChars:original.system.length+original.user.length}),original);
});
test('M33 ranking waits for pending and running embeddings and accepts every terminal status', {skip:!process.env.DATABASE_URL}, async t => {
  const f = await incidentFixture(t), key = await f.project();
  const {incidentId:id} = await (await f.request('/events',key,'POST',{message:'rank gate'})).json();
  for (const state of ['pending','running','failed','skipped','done']) {
    await f.db.query("UPDATE incidents SET embed_status=$2,analysis_status='done',llm_status='pending',worker_token=NULL WHERE id=$1",[id,state]);
    const result = await claimNextForRanking(f.db);
    assert.equal(result?.id ?? null,['pending','running'].includes(state) ? null : id);
  }
});
test('M35 the review cache follows the rendered incident history', () => {
  const hash = promptKey(prompt([past]));
  assert.equal(promptKey(prompt([{...past}])),hash);
  assert.notEqual(promptKey(prompt([{...past,resolutionNote:'Restore config'}])),hash);
});
