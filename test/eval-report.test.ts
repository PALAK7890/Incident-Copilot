import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runCli } from '../src/eval/cli.js';
import { compareToBaseline, formatJson, formatReport, reportSchema, summarize } from '../src/eval/report.js';
import { evaluate } from '../src/eval/runner.js';
import { loadScenarios } from '../src/eval/scenarios.js';

const scenarios = await loadScenarios('eval/scenarios');
const options = { mode:'deterministic' as const, weight:0.4, generatedAt:'2026-05-01T00:00:00Z' };
const results = summarize(await evaluate(scenarios,null),options);
const quiet = {log:()=>{}, error:()=>{}};

test('E37 markdown contains all measurement sections', () => {
  const md = formatReport(results,options);
  for(const label of ['Headline','deterministic','blended','Per bug class','Per tag','Abstention rate','p50','p95','Wilson','n/a']) {
    assert.ok(md.includes(label),label);
  }
});
test('E38 json reports validate against the public report schema', () => {
  assert.deepEqual(reportSchema.parse(formatJson(results)),results);
  assert.equal(reportSchema.safeParse({...results, tokens:{inputTokens:-1,outputTokens:0}}).success,false);
});
test('E39 repeated fixed-time evaluations produce identical output bytes', async () => {
  const again = summarize(await evaluate(scenarios,null),options);
  assert.equal(formatReport(results,options),formatReport(again,options));
  assert.equal(JSON.stringify(formatJson(results)),JSON.stringify(formatJson(again)));
});
test('E40 baseline gate allows five points of drop and names regressions', () => {
  const baseline = {top1:0.6,top3:0.8};
  assert.equal(compareToBaseline({top1:0.6,top3:0.76},baseline).ok,true);
  assert.deepEqual(compareToBaseline({top1:0.6,top3:0.74},baseline),{ok:false,regressions:['top3']});
  assert.equal(compareToBaseline({top1:0.55,top3:0.75},baseline).ok,true);
});
test('E41 malformed mode flags and missing scenarios are usage errors', async () => {
  for(const args of [['--mode=bogus'],['--scenarios=/nonexistent-eval-dir'],['--weight=1.01']]) {
    let msg='';
    assert.equal(await runCli(args,{}, {log:()=>{},error:s=>{msg=s;}}),2);
    assert.match(msg,/Usage:/);
  }
});
test('E42 threshold compares against the measured top three fraction', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ic-eval-gate-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const source = scenarios[0]!;
  const culprit = source.commits.find(c => c.sha === source.expectedCulprit)!;
  for (let i = 0; i < 6; i++) {
    const scenario = {...source, id: String(i), commits:[culprit],
      stack: i === 5 ? 'Error\n at fail (src/unrelated.ts:1:1)' : source.stack};
    await writeFile(join(dir, i + '.json'), JSON.stringify(scenario));
  }
  for(const [minimum,code] of [['0.84',1],['0.8333',0],['0.7',0]] as const) {
    assert.equal(await runCli(['--scenarios='+dir,'--min-top3='+minimum],{},quiet),code);
  }
});
test('E43 sweep output appears only on request', async () => {
  for(const sweep of [true,false]) {
    let md='';
    assert.equal(await runCli(sweep?['--sweep']:[],{}, {log:s=>{md=s;},error:assert.fail}),0);
    assert.equal(md.includes('Weight sweep'),sweep);
    assert.equal(md.includes('Recommended weight'),sweep);
  }
});
test('E44 reports recordings output and errors exclude the configured key', async t => {
  const root=await mkdtemp(join(tmpdir(),'ic-eval-secret-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const dir=join(root,'scenarios'), recordings=join(root,'recordings');
  await mkdir(dir);
  const s=scenarios[0]!;
  await writeFile(join(dir,'one.json'),JSON.stringify(s));
  const key='sentinel-never-serialize';
  const logs:string[]=[];
  const io={log:(msg:string)=>logs.push(msg),error:(msg:string)=>logs.push(msg)};
  const fake=async()=>Response.json({content:[{type:'text',text:JSON.stringify({
    summary:'sample '+key,suspects:[{commitSha:s.expectedCulprit, confidence:0.8, reasoning:key,citations:[]}],
  })}],usage:{input_tokens:10,output_tokens:2}});
  for(const mode of ['deterministic','live','record','replay']) {
    const output=join(root,mode+'.md');
    assert.equal(await runCli(['--mode='+mode,'--scenarios='+dir,'--recordings='+recordings,'--out='+output],
      { LLM_API_KEY:key },io,fake,options.generatedAt),0);
    logs.push(await readFile(output,'utf8'),await readFile(join(root,mode+'.json'),'utf8'));
  }
  for(const filename of await readdir(recordings)) logs.push(await readFile(join(recordings,filename),'utf8'));
  assert.equal(await runCli(['--mode='+key],{LLM_API_KEY:key},io),2);
  assert.ok(!logs.join('\n').includes(key));
});
