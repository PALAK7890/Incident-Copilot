import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { analysisConfig } from '../src/analysis/config.js';
import { LlmError } from '../src/llm/error.js';
import { buildPrompt } from '../src/llm/prompt.js';
import { promptKey } from '../src/ranking/review.js';
import { rankCandidates } from '../src/ranking/scoring.js';
import { modeClient, ReplayMissError } from '../src/eval/llm-modes.js';
import { runCli } from '../src/eval/cli.js';
import { loadScenarios } from '../src/eval/scenarios.js';
import { evaluate, prepare, scores } from '../src/eval/runner.js';
import { summarize } from '../src/eval/report.js';

const scenarios = await loadScenarios('eval/scenarios');
const config = analysisConfig({});
// These recorded prompts exercise a source-only deadline miss. The dev variant now tests configuration recall.
const timeout = scenarios.find(s => s.id === '04-timeout')!;
const sourceTimeout = {...timeout, commits: timeout.commits.map(c => c.sha !== timeout.expectedCulprit ? c : {
  ...c, files: c.files.map(file => ({...file, filename: 'src/defaults.ts'})),
})};
const synthetic = [sourceTimeout, ...scenarios.filter(s => ['12-lock','14-input'].includes(s.id))];
const directory = 'test/fixtures/synthetic-recordings';
const opts = { ...config.llm, apiKey: 'sentinel-value-never-persist' };
const options = { mode: 'replay' as const, generatedAt:'2026-05-01T00:00:00Z', weight:0.4 };
const prompt = buildPrompt(prepare(synthetic[0]!, config).promptInput, {maxChars:24000});
async function scratch(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(),'ic-eval-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  return dir;
}
const providerResponse = (text: string) => Response.json({
  content:[{type:'text',text}],usage:{input_tokens:100,output_tokens:10}, privateMetadata:'omit',
}, {headers:{'x-api-key': opts.apiKey}});
const answer = (sha: string) => JSON.stringify({ summary:'Example', suspects:[{
  commitSha:sha,confidence:0.9,reasoning:'Affected line',citations:[],
}] });

test('E25 recordings and production use the same prompt identity', () => {
  assert.equal(promptKey(prompt), createHash('sha256').update(prompt.system + '\n' + prompt.user).digest('hex'));
});
test('E26 replay reads the exact reply or raises a typed miss', async () => {
  const replay = modeClient('replay',directory,opts)!;
  const expected = JSON.parse(await readFile(join(directory,promptKey(prompt)+'.json'),'utf8'));
  assert.equal(await replay.complete(prompt), expected.text);
  await assert.rejects(replay.complete({...prompt,user:'unknown'}), (e) => e instanceof ReplayMissError && e.code==='replay_miss');
});
test('E27 record writes only text model hash and usage', async t => {
  const dir = await scratch(t);
  const client = modeClient('record',dir,{...opts,fetch:async () => providerResponse('echo '+opts.apiKey)})!;
  assert.equal(await client.complete(prompt),'echo [REDACTED]');
  const file = await readFile(join(dir,promptKey(prompt)+'.json'),'utf8');
  assert.deepEqual(Object.keys(JSON.parse(file)).sort(),['key','model','text','usage']);
  for(const secret of [opts.apiKey,'x-api-key','anthropic-version','privateMetadata']) assert.ok(!file.includes(secret));
  const structured = modeClient('record', dir, {
    ...opts, fetch: async () => providerResponse(JSON.stringify({summary:'api_key=private-value', suspects:[]})),
  })!;
  assert.deepEqual(JSON.parse(await structured.complete(prompt)), {summary:'api_key=[REDACTED]', suspects:[]});
});
test('E28 live modes require a key before any network access', async () => {
  let calls = 0;
  for(const mode of ['live','record']) {
    const code = await runCli(['--mode='+mode],{}, {log:()=>{}, error:(s)=>assert.match(s,/LLM_API_KEY/)},
      async () => { calls++; return Response.json({}); });
    assert.equal(code,2);
  }
  assert.equal(calls,0);
});
test('E29 tracks measured live call time and usage', async () => {
  const s = scenarios[0]!;
  const client = modeClient('live','unused',{...opts,fetch:async () => providerResponse(answer(s.expectedCulprit!))});
  let now = 0;
  const [row] = await evaluate([s],client,config, () => (now += 23));
  assert.deepEqual(row?.calls,[{ms:23,usage:{inputTokens:100,outputTokens:10}}]);
});
test('E30 invalid then valid reply follows the production retry', async () => {
  const s = scenarios[0]!;
  const requests: string[] = [];
  const [row] = await evaluate([s],{async complete(p) {
    requests.push(p.user);
    return requests.length === 1 ? 'invalid' : answer(s.expectedCulprit!);
  }});
  assert.equal(requests.length,2);
  assert.ok(requests[1]!.startsWith(requests[0]!+'\n\nYour previous reply was invalid (no_json)'));
  assert.equal(row?.status,'reviewed');
});
test('E31 failed llm stage falls back and the next scenario runs', async () => {
  let calls = 0;
  const rows = await evaluate(scenarios.slice(0,2),{async complete() {
    if(++calls===1) throw new LlmError('rate_limited');
    return answer(scenarios[1]!.expectedCulprit!);
  }});
  assert.equal(rows[0]?.status,'llm_failed');
  assert.equal(rows[0]?.error,'rate_limited');
  assert.deepEqual(scores(rows[0]!,0.4),scores(rows[0]!,0.4,true));
  assert.equal(rows[1]?.status,'reviewed');
  assert.equal(summarize(rows,options).llmFailed,1);
});
test('E32 synthetic replay yields hand calculated retrieval and abstention', async () => {
  const rows = await evaluate(synthetic,modeClient('replay',directory,opts));
  const report = summarize(rows,options);
  assert.deepEqual(report.scenarios.map(s=>s.blendedRank),[null,1,null]);
  assert.equal(report.headline.blended.n,2);
  assert.equal(report.headline.blended.top1,0.5);
  assert.equal(report.headline.blended.top3,0.5);
  assert.equal(report.headline.blended.mrr,0.5);
  assert.equal(report.abstention.blended,1);
});
test('E33 deterministic evaluation is offline and follows the shared ranker', async () => {
  let network = 0;
  const client = modeClient('deterministic','unused',{...opts,fetch:async () => {network++; throw Error();}});
  const rows = await evaluate(scenarios,client,config);
  for(const [i,s] of scenarios.entries()) {
    const ranked = rankCandidates({
      incident: s.incident, frames: prepare(s, config).promptInput.frames,
      candidates: s.commits, topN: config.topN, llmValue: null, weight: 0.4,
    });
    const idx = ranked.findIndex(c=>c.commitSha===s.expectedCulprit);
    assert.equal(scores(rows[i]!,0.4).rank, idx<0 ? null : idx+1);
  }
  assert.equal(network,0);
});
test('E34 unanswerable cases count only toward abstention', async () => {
  const report = summarize(await evaluate(scenarios,null),options);
  assert.equal(report.headline.deterministic.n,15);
  assert.equal(report.abstention.n,4);
  assert.equal(report.abstention.deterministic,0.75);
});
test('E35 cli writes only the report pair under the requested directory', async t => {
  const dir = await scratch(t);
  assert.equal(await runCli(['--out='+join(dir,'summary.md'),'--recordings='+join(dir,'recordings')],{},
    {log:()=>{},error:assert.fail}),0);
  assert.deepEqual((await readdir(dir)).sort(),['summary.json','summary.md']);
});
test('E36 accounts for all usage and estimated cost', async () => {
  const rows = await evaluate(synthetic,modeClient('replay',directory,opts));
  const report = summarize(rows,{...options,prices:{inPerMTok:3,outPerMTok:15}});
  assert.deepEqual(report.tokens,{inputTokens:300,outputTokens:30});
  assert.equal(report.calls,3);
  assert.equal(report.estimatedCost,0.00135);
  assert.equal(summarize(rows,options).estimatedCost,null);
});
