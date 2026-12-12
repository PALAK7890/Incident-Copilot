import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,writeFile,cp,rm,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test, {type TestContext} from 'node:test';
import {updateResults} from '../scripts/docs-results.js';

async function fixture(t:TestContext){
  const root=await mkdtemp(join(tmpdir(),'incident-docs-')); t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'eval/memory'),{recursive:true}); await mkdir(join(root,'eval/recordings'));
  for(const p of ['eval/baseline.json','eval/memory/baseline-local.json','eval/recordings/.gitkeep'])
    await cp(p,join(root,p));
  await writeFile(join(root,'README.md'),'Outside\n<!-- results:start -->\n<!-- results:end -->\nAfter\n');
  const git=(...args:string[])=>execFileSync('git',args,{cwd:root,stdio:'ignore'});
  git('init','-q'); git('add','eval'); await updateResults(root,false);
  const read=()=>readFile(join(root,'README.md'),'utf8'); return {root,git,read};
}
test('H26 generated documentation detects a changed baseline and rewrites only the marked region',async t=>{
  const {root,read}=await fixture(t); assert.ok(await updateResults(root,true));
  const path=join(root,'eval/baseline.json'), report=JSON.parse(await readFile(path,'utf8'));
  report.headline.deterministic.top1=.1375; await writeFile(path,JSON.stringify(report));
  assert.equal(await updateResults(root,true),false); await updateResults(root,false);
  assert.ok(await updateResults(root,true)); assert.match(await read(),/^Outside\n[\s\S]*13\.75%[\s\S]*After\n$/);
});
test('H27 a recorded report is used only alongside tracked ranking recordings',async t=>{
  const {root,read,git}=await fixture(t);
  assert.ok((await read()).split('\n').includes('Live-model results: not measured.'));
  const key='a'.repeat(64),record={key,model:'fixture-only',text:'synthetic test response'};
  await writeFile(join(root,'eval/recordings',key+'.json'),JSON.stringify(record));
  const report=JSON.parse(await readFile(join(root,'eval/baseline.json'),'utf8'));
  report.mode='replay'; report.recommendedWeight=report.weight;
  await writeFile(join(root,'eval/baseline-recorded.json'),JSON.stringify(report));
  git('add','eval'); await updateResults(root,false);
  assert.ok((await read()).includes('Recorded model ranking')); assert.ok(!(await read()).includes('Live-model results: not measured.'));
});
test('H28 generated percentages trace to the inputs and an invented measurement fails the check',async t=>{
  const {root,read}=await fixture(t); const text=await read();
  const ranking=JSON.parse(await readFile(join(root,'eval/baseline.json'),'utf8'));
  const memory=JSON.parse(await readFile(join(root,'eval/memory/baseline-local.json'),'utf8'));
  const measured:number[]=[];
  function visit(obj:unknown){
    if(typeof obj==='number') measured.push(Number((obj*100).toFixed(2)));
    else if(obj && typeof obj==='object') Object.values(obj).forEach(visit);
  }
  visit(ranking.headline); visit(ranking.byTag); visit(memory.sets);
  for(const match of text.matchAll(/(\d+(?:\.\d+)?)%/g)) assert.ok(measured.includes(Number(match[1])));
  await writeFile(join(root,'README.md'),text.replace('<!-- results:start -->','<!-- results:start -->\n99.1234567%'));
  assert.equal(await updateResults(root,true),false);
});
test('H29 the readme has its operational sections, one diagram and valid repository links',async()=>{
  const text=await readFile('README.md','utf8');
  for(const section of ['Architecture','How it works','Security model','Cost controls','Operations','Limitations','Quickstart','Evaluation'])
    assert.ok(text.includes('## '+section));
  assert.equal(text.split('```mermaid').length,2);
  for(const marker of ['start','end']) assert.equal(text.split('<!-- results:'+marker+' -->').length,2);
  for(const [,target] of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)){
    if(!target || /^(?:https?:|#)/.test(target)) continue;
    await access(target.split('#')[0]!);
  }
  for(const [,path] of text.matchAll(/`((?:eval|scripts|src|test|sdk|web|demo|db)\/[\w./-]+)`/g)) await access(path!);
});
test('H30 readme uses measured language and omits provider prices and decorative claims',async()=>{
  const text=await readFile('README.md','utf8');
  assert.doesNotMatch(text,/state-of-the-art|production-ready|blazing|gradient|\$\s*\d/i);
});

test('evaluation provenance is generated from history and detects a changed edit ID', async t => {
  const root = await mkdtemp(join(tmpdir(), 'incident-provenance-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  execFileSync('git', ['clone', '--quiet', '--local', '--no-hardlinks', '.', root]);
  await updateResults(root, false);
  const path = join(root, 'README.md');
  const readme = await readFile(path, 'utf8');
  const edits = execFileSync('git', ['log', '--format=%H', '--diff-filter=M', '--', 'eval/heldout'],
    {cwd: root, encoding: 'utf8'}).trim().split('\n');
  assert.equal(edits.length, 2);
  const section = readme.split('## Evaluation provenance')[1]!.split('<!-- results:end -->')[0]!;
  assert.match(section, /Do not cite per-tag held-out numbers/);
  for (const edit of edits) {
    const id = edit.slice(0, 7);
    assert.ok(section.includes(id));
    await writeFile(path, readme.replace(id, '0000000'));
    assert.equal(await updateResults(root, true), false);
  }
});
