import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runCli, type MinedInput } from '../src/eval/cli.js';
import { loadScenarios } from '../src/eval/scenarios.js';
import { evaluate } from '../src/eval/runner.js';
import { summarize } from '../src/eval/report.js';
import { baselinePath } from '../src/eval/mined/evidence.js';
import { dropReasons, noise } from '../src/eval/mined/schema.js';
import { minedGate } from '../src/eval/mined/summary.js';
import { countOutcome, newFunnel } from '../scripts/mine/cases.js';
import { minedRows, syncRegion, updateResults } from '../scripts/docs-results.js';

// Exercise the separate reporting path with already committed synthetic dev inputs in memory.
// No public history is mined, loaded or scored by this test harness.
const dev=await loadScenarios('eval/scenarios');
const answerable=dev.filter(s=>s.expectedCulprit);
const scenarios=answerable.slice(0,4);
const generatedAt='2026-01-01T00:00:00Z';
const funnel=newFunnel(generatedAt.slice(0,10),['synthetic']);
for(const _ of scenarios) countOutcome(funnel,'kept');
countOutcome(funnel,'out_of_window');
funnel.repositoriesExamined=funnel.repositoriesKept=1;
funnel.repositories.push({repo:'local/example',license:'MIT',kept:funnel.kept,issuesSeen:funnel.issuesSeen,dropReason:null});
const baseline=summarize(await evaluate(scenarios,null),{mode:'deterministic',weight:.4,generatedAt,funnel});
const input:MinedInput={scenarios,funnel,baseline};

async function run(args:string[],data:MinedInput|null=input) {
  const log:string[]=[];
  let requests=0;
  const code=await runCli(args,{}, {log:s=>log.push(s),error:s=>log.push(s)},
    async()=>{requests++;throw new Error('Offline test');},generatedAt,async()=>data);
  assert.equal(requests,0);
  return {code,text:log.join('\n')};
}

test('S24 offline mined evaluation has its own table, sample size and both intervals',async()=>{
  const one=await run(['--set=mined']);
  assert.equal(one.code,0);
  assert.match(one.text,/evaluation — Mined/);
  assert.match(one.text,/answerable \| deterministic \| 4 \|/);
  assert.match(one.text,/95% Wilson interval \(top 3\).*95% Wilson interval \(recall\)/);
  const all=await run(['--set=all']);
  assert.equal(all.code,0);
  assert.match(all.text,/evaluation — Dev[\s\S]+evaluation — Held-out[\s\S]+evaluation — Mined/);
  const absent=await run(['--set=mined'],null);
  assert.equal(absent.code,0);assert.match(absent.text,/Skipping mined.*baseline-mined/);
  assert.doesNotMatch((await run(['--set=all'],null)).text,/evaluation — Mined/);
});

test('S25 mined sweeps are rejected and the all-set sweep is dev only',async t=>{
  const invalid=await run(['--sweep','--set=mined']);
  assert.equal(invalid.code,2);assert.match(invalid.text,/dev-only/);
  const temp=mkdtempSync(join(tmpdir(),'sweep-reports-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const all=await run(['--sweep','--set=all','--out='+join(temp,'all.md')]);
  assert.equal(all.code,0);
  const {sets}=JSON.parse(readFileSync(join(temp,'all.json'),'utf8'));
  assert.ok(sets.dev.sweep.length);
  for(const row of sets.dev.sweep)assert.equal(row.n,answerable.length);
  assert.equal(sets.heldout.sweep,undefined);
  assert.equal(sets.mined.sweep,undefined);
  assert.equal(sets.mined.recommendedWeight,undefined);
});

test('S26 the report and generated README disclose noise and every funnel outcome',async()=>{
  const report=await run(['--set=mined']);
  const docs=minedRows(baseline,funnel).join('\n');
  for(const text of [report.text,docs]) {
    assert.ok(text.includes(noise));
    assert.ok(text.includes('out_of_window) as a share of all examined candidate issues — 20.00%'));
    for(const k of dropReasons)assert.ok(text.includes('| '+k+' | '+funnel.drops[k]+' |'));
  }
  if (existsSync(baselinePath))assert.ok(readFileSync('README.md','utf8').includes(noise));
});

test('S27 docs check detects baseline drift and passes again after regeneration',async()=>{
  assert.ok(await updateResults(process.cwd(),true));
  let readme='<!-- results:start -->\n<!-- results:end -->';
  const sync=(data:typeof baseline,check:boolean)=>syncRegion(readme,minedRows(data,funnel).join('\n'),check,
    async s=>{readme=s;});
  assert.ok(await sync(baseline,false));
  assert.ok(await sync(baseline,true));
  const updated=structuredClone(baseline);
  updated.headline.deterministic.top1=baseline.headline.deterministic.top1===0?1:0;
  assert.equal(await sync(updated,true),false);
  assert.ok(await sync(updated,false));
  assert.ok(await sync(updated,true));
});

test('S28 eval:ci uses the offline mined gate and compares at the exact floor',async()=>{
  const {scripts}=JSON.parse(readFileSync('package.json','utf8'));
  assert.match(scripts['eval:ci'],/npm run eval:mined/);
  assert.match(scripts['eval:mined'],/mined\/offline/);
  assert.equal(minedGate(.8765),.82);
  assert.equal(minedGate(.57),.52);
  assert.equal(minedGate(.01),0);
  const miss={...scenarios[0]!,stack:'Error: isolated\n at read (never-seen.zzz:42:7)'};
  const altered={...input,scenarios:[...scenarios.slice(1),miss]};
  const actual=summarize(await evaluate(altered.scenarios,null),{mode:'deterministic',weight:.4,generatedAt}).headline.deterministic.top3;
  assert.ok(actual>0 && actual<1);
  for(const [limit,expected] of [[actual-.01,0],[actual,0],[actual+.01,1]] as const)
    assert.equal((await run(['--set=mined','--min-top3='+limit],altered)).code,expected);
  const strict=structuredClone(altered);
  strict.baseline.headline.deterministic.top3=1;
  assert.equal((await run(['--set=mined','--mined-gate'],strict)).code,1);
  assert.equal((await run(['--set=mined','--mined-gate'],null)).code,0);
});

test('S29 existing dev and blind tables are unchanged by adding a third report',async()=>{
  const base=await run(['--set=all'],null), combined=await run(['--set=all']);
  assert.equal(base.code,0);assert.equal(combined.code,0);
  assert.equal(combined.text.split('# Incident Copilot evaluation — Mined')[0]!.trim(),
    base.text.slice(base.text.indexOf('# Incident Copilot evaluation')).trim());
});
