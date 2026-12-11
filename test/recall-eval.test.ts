import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {classifyRiskFile, hasDependencyFrames} from '../src/analysis/expansion.js';
import {runCli} from '../src/eval/cli.js';
import {shortlistRecall} from '../src/eval/metrics.js';
import {reportSchema} from '../src/eval/report.js';
import {loadScenarios} from '../src/eval/scenarios.js';
import {evaluate, scores} from '../src/eval/runner.js';
import {analysisConfig} from '../src/analysis/config.js';
import {parseAnalysisFrames} from '../src/fingerprint.js';
import {redactSecrets} from '../src/redact.js';

const dev = await loadScenarios('eval/scenarios');
const blind = await loadScenarios('eval/heldout');
const readReport = async (file: string) => reportSchema.parse(JSON.parse(await readFile('eval/'+file+'.json','utf8')));
const baseline = await readReport('baseline');
const frozen = await readReport('baseline-heldout');
const quiet = {log: (_s: string) => {},error: (_s: string) => {}};
const offline: typeof fetch = async () => { throw Error('Unexpected external request'); };
const noGit = 'Ranking provenance requires a checkout with the complete commit history';

test('R23 shortlist recall counts answerable hits at any rank', () => {
  assert.equal(shortlistRecall([1,null,3,null]),0.5);
  assert.equal(shortlistRecall([]),0);
  assert.equal(shortlistRecall([6,null,null]),0.3333);
});
test('R24 lost configuration and dependency culprits enter the shortlist and rank one is preserved', async () => {
  const rows = await evaluate(dev,null,analysisConfig({}));
  const byId = new Map(rows.map(r=>[r.id,scores(r,0.4,true).rank]));
  const misses = baseline.scenarios.filter(r => r.expectedCulprit && r.deterministicRank === null && /configuration|dependency/.test(r.bugClass));
  assert.deepEqual(misses.map(r=>r.id),['04-timeout','05-codec','17-archive']);
  for (const row of misses) assert.ok(byId.get(row.id),row.id);
  for (const row of baseline.scenarios.filter(r => r.deterministicRank === 1)) assert.equal(byId.get(row.id),1,row.id);
});
test('R25 expanded dev ranks agree with all difficulty labels and floors',async () => {
  const rows = await evaluate(dev,null,analysisConfig({}));
  for (const r of rows) assert.equal(r.tag,!r.expectedCulprit?'unanswerable':scores(r,0.4,true).rank===1?'easy':'hard',r.id);
  assert.ok(rows.filter(s=>s.tag==='easy').length>=6);
  assert.ok(rows.filter(s=>s.tag==='hard').length>=3);
});
test('R26 blind fixtures preserve the required mix, causal labels and plausible alternatives', () => {
  assert.equal(blind.length,10);
  assert.equal(blind.filter(s=>s.expectedCulprit).length,8);
  assert.equal(blind.filter(s=>!s.expectedCulprit).length,2);
  const shas=new Set<string>();
  let config=0, dep=0;
  for (const s of blind) {
    const original=frozen.scenarios.find(row=>row.id===s.id)!;
    assert.equal(s.tag,!s.expectedCulprit?'unanswerable':original.deterministicRank===1?'easy':'hard',s.id);
    const frames=parseAnalysisFrames(s.stack);
    assert.ok(frames.some(f=>f.inApp),s.id);
    assert.equal(redactSecrets(JSON.stringify(s)),JSON.stringify(s));
    assert.ok(s.commits.length>=4 && s.commits.length<=8);
    assert.ok(s.commits.filter(c=>c.sha!==s.expectedCulprit).length>=2);
    for (const c of s.commits) {
      assert.ok(!shas.has(c.sha)); shas.add(c.sha);
      for (const f of c.files) {
        const [header,...lines]=f.patch.split('\n');
        const h=/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(header!);
        assert.ok(h,f.filename);
        assert.equal(lines.filter(l=>/^[ -]/.test(l)).length,Number(h[1]??1));
        assert.equal(lines.filter(l=>/^[ +]/.test(l)).length,Number(h[2]??1));
      }
    }
    const kinds=s.commits.find(c=>c.sha===s.expectedCulprit)?.files.map(f=>classifyRiskFile(f.filename))??[];
    if (kinds.includes('dependency_manifest')) {dep++; assert.ok(hasDependencyFrames(frames));}
    else if (kinds.includes('config_file')) config++;
  }
  assert.ok(config>=3 && dep>=2);
});
test('R27 sweeps exclude blind observations even when both sets are reported',async t => {
  const dir=await mkdtemp(join(tmpdir(),'ic-sweep-')); t.after(()=>rm(dir,{recursive:true,force:true}));
  const errors: string[]=[];
  const io={...quiet,error:(s:string)=>errors.push(s)};
  for (const flags of [['--set=heldout'],['--scenarios=eval/heldout']])
    assert.equal(await runCli([...flags,'--sweep'],{},io,offline),2);
  assert.ok(errors.every(s=>s.includes('sweep is dev-only')));
  assert.equal(await runCli(['--set=all','--sweep','--out='+join(dir,'all.md')],{},io,offline),0);
  const {sets}=JSON.parse(await readFile(join(dir,'all.json'),'utf8'));
  assert.ok(sets.dev.sweep.length>0);
  for(const weight of sets.dev.sweep) assert.equal(weight.n,dev.filter(r=>r.expectedCulprit).length);
  assert.equal(sets.heldout.sweep,undefined);
  assert.equal(sets.heldout.recommendedWeight,undefined);
});
test('R28 tables, baseline comparisons and JSON reproduce byte for byte for each set',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ic-set-reports-')); t.after(()=>rm(dir,{recursive:true,force:true}));
  async function run() {
    const path=join(dir,'both');
    assert.equal(await runCli(['--set=all','--baseline=eval/baseline.json','--out='+path+'.md'],{},quiet,offline),0);
    return [await readFile(path+'.md','utf8'),await readFile(path+'.json','utf8')] as const;
  }
  const [md,json]=await run();
  assert.deepEqual(await run(),[md,json]);
  assert.match(md,/evaluation — Dev[\s\S]+evaluation — Held-out/);
  assert.match(md,/Baseline headline/); assert.match(md,/Wilson interval/); assert.match(md,/Shortlist recall/);
  const {sets}=JSON.parse(json);
  for(const [name,original] of [['dev',baseline],['heldout',frozen]] as const) {
    assert.deepEqual(sets[name].baseline.headline,original.headline);
    const {baseline: publishedBaseline,...measured}=sets[name];
    assert.equal(publishedBaseline.headline.deterministic.n,measured.headline.deterministic.n);
    assert.deepEqual(measured,JSON.parse(await readFile('eval/ranking-'+name+'.json','utf8')));
  }
});
test('R29 minimum recall gates the selected set at its measured boundary',async()=>{
  const rows=await evaluate(blind.filter(s=>s.expectedCulprit),null,analysisConfig({}));
  const actual=shortlistRecall(rows.map(r=>scores(r,0.4,true).rank));
  assert.ok(actual>0 && actual<1);
  for(const [gate,code] of [[actual,0],[actual-0.01,0],[actual+0.001,1]] as const)
    assert.equal(await runCli(['--set=heldout','--min-recall='+gate],{},quiet,offline),code);
  assert.equal(await runCli(['--min-recall=1.01'],{},quiet,offline),2);
});
test('R30 both deterministic sets run with outbound requests disabled',async t=>{
  const fetchMock=t.mock.method(globalThis,'fetch',offline);
  assert.equal(await runCli(['--mode=deterministic','--set=all'],{},quiet),0);
  assert.equal(fetchMock.mock.callCount(),0);
});
test('R31 former held-out ids belong exclusively to dev and both sets have distinct identities',()=>{
  const devIds=dev.map(s=>s.id), blindIds=blind.map(s=>s.id);
  for(const id of ['16-inventory','17-archive','18-delivery','19-labels']) {
    assert.ok(devIds.includes(id)); assert.ok(!blindIds.includes(id));
  }
  assert.equal(new Set([...devIds,...blindIds]).size,dev.length+blind.length);
});
test('R32 the captured blind ranks predate the expansion implementation',t=>{
  const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  try {
    if(git('rev-parse','--is-shallow-repository')==='true' || !git('rev-parse','--verify','HEAD')) return t.skip(noGit);
  } catch {return t.skip(noGit);}
  const adds=(file:string)=>git('log','--diff-filter=A','--format=%H','--',file).split('\n').filter(Boolean);
  const [expansion]=adds('src/analysis/expansion.ts');
  const captures=adds('eval/baseline-heldout.json');
  if(!expansion || !captures.length) return t.skip(noGit);
  const ids=blind.map(s=>s.id).sort();
  const capture=captures.find(sha=>{
    const snapshot=reportSchema.parse(JSON.parse(git('show',sha+':eval/baseline-heldout.json')));
    return JSON.stringify(snapshot.scenarios.map(s=>s.id).sort())===JSON.stringify(ids);
  });
  assert.ok(capture && capture!==expansion);
  git('merge-base','--is-ancestor',capture,expansion);
  const snapshot=reportSchema.parse(JSON.parse(git('show',capture+':eval/baseline-heldout.json')));
  assert.equal(snapshot.headline.deterministic.n,8);
  assert.deepEqual(snapshot.headline,frozen.headline);
  assert.deepEqual(snapshot.byBugClass,frozen.byBugClass);
  assert.deepEqual(snapshot.scenarios.map(({tag:_tag,...r})=>r),frozen.scenarios.map(({tag:_tag,...r})=>r));
});
test('R33 generated documentation reports blind answerable n and shortlist recall',async()=>{
  execFileSync('npm',['run','docs:check'],{stdio:'pipe'});
  const r=await readReport('ranking-heldout');
  const region=(await readFile('README.md','utf8')).split('<!-- results:start -->')[1]!.split('<!-- results:end -->')[0]!;
  const row=region.split('\n').find(l=>l.startsWith('| Held-out | All answerable |'))!.split('|').map(s=>s.trim());
  assert.equal(Number(row[3]),blind.filter(s=>s.expectedCulprit).length);
  assert.equal(row[7],Number((r.headline.deterministic.shortlistRecall!*100).toFixed(2))+'%');
});
test('R34 the complete blind ranking table comes from current reports',async()=>{
  const r=await readReport('ranking-heldout');
  const pct=(n:number)=>Number((n*100).toFixed(2))+'%';
  const expected=[['All answerable',r.headline],...Object.entries(r.byTag)] as const;
  const lines=expected.flatMap(entry=>{
    const [tag,group]=entry as [string,typeof r.headline];
    const m=group.deterministic;
    return m.n ? ['| '+['Held-out',tag,m.n,pct(m.top1),pct(m.top3),m.mrr.toFixed(4),pct(m.shortlistRecall!),m.top3Interval.map(pct).join('–')].join(' | ')+' |'] : [];
  });
  const ranking=(await readFile('README.md','utf8')).split('<!-- results:start -->')[1]!.split('**Local token-overlap')[0]!;
  assert.deepEqual(ranking.split('\n').filter(l=>l.includes('Held-out')),lines);
});
test('R35 corpus, baselines and report denominators agree with the relocated files',async()=>{
  const current=await readReport('ranking-dev');
  for(const r of [baseline,current]) {
    assert.equal(r.headline.total,dev.length);
    assert.equal(r.headline.deterministic.n,dev.filter(s=>s.expectedCulprit).length);
    assert.equal(r.abstention.n,dev.filter(s=>s.tag==='unanswerable').length);
    assert.deepEqual(r.scenarios.map(s=>s.id),dev.map(s=>s.id));
  }
});
