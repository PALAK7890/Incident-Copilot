import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { runCli } from '../src/eval/memory/cli.js';
import { loadFixtures } from '../src/eval/memory/fixtures.js';
import { falsePositiveRate, mrr, pickThreshold, recallAtK } from '../src/eval/memory/metrics.js';
import { evalEmbedder } from '../src/eval/memory/modes.js';
import { parseStack } from '../src/fingerprint.js';
import { redactSecrets } from '../src/redact.js';

test('M36 memory metrics include misses and handle empty inputs', () => {
  const ranks = [1,2,4,null];
  assert.equal(recallAtK(ranks,3),.5); assert.equal(mrr(ranks),.4375);
  assert.equal(falsePositiveRate([true,false,false,false]),.25);
  assert.deepEqual([recallAtK([],3),mrr([]),falsePositiveRate([])],[0,0,0]);
});
test('M37 choose the highest-recall eligible threshold with conservative ties and fallback', () => {
  const cases = [
    {rows:[[.5,1,.16],[.7,.8,.15],[.8,.5,0]],want:.7},
    {rows:[[.5,1,.1],[.7,1,.15]],want:.7},
    {rows:[[.5,1,.3],[.6,.7,.2],[.8,.1,.2]],want:.8},
  ];
  for (const {rows,want} of cases) {
    assert.equal(pickThreshold(rows.map(([threshold,recallAt3,falsePositiveRate]) =>
      ({threshold:threshold!,recallAt3:recallAt3!,falsePositiveRate:falsePositiveRate!}))),want);
  }
});
test('M38 synthetic corpora have disjoint ids real frames and replicated target groups', async () => {
  const seen = new Set<string>();
  for (const name of ['dev','heldout'] as const) {
    const fixtures = await loadFixtures(name);
    const history = fixtures.flatMap(f => f.history), queries = fixtures.flatMap(f => f.queries);
    const groups = new Map<string,number>();
    for (const h of history) groups.set(h.group,(groups.get(h.group) ?? 0)+1);
    const targets = new Set(queries.flatMap(q => q.expectedGroup ? [q.expectedGroup] : []));
    assert.ok(targets.size >= (name === 'dev' ? 12 : 8));
    for (const group of targets) assert.ok((groups.get(group) ?? 0) >= 2);
    if (name === 'dev') assert.ok([...groups.values()].filter(v => v === 1).length >= 8);
    assert.ok(queries.filter(q => q.expectedGroup === null).length >= 6);
    assert.equal(JSON.stringify(fixtures),redactSecrets(JSON.stringify(fixtures)));
    for (const item of [...fixtures,...history,...queries]) {
      assert.ok(!seen.has(item.id),item.id); seen.add(item.id);
      if ('stack' in item) assert.ok(parseStack(item.stack).length > 0,item.id);
    }
  }
});
const offline = async () => {throw new Error('unexpected_network');};
function output() {
  const lines: string[] = [];
  return {lines, log:(v:string)=>{lines.push(v);}, error:(v:string)=>{lines.push(v);}};
}
test('M39 only dev queries feed a sweep, even when reporting both sets', async () => {
  assert.equal(await runCli(['--set=heldout','--sweep'],{},output(),offline),2);
  const io = output();
  assert.equal(await runCli(['--set=all','--sweep'],{},io,offline),0);
  assert.match(io.lines[0]!,/## Dev threshold sweep/);
  assert.match(io.lines[0]!,/## Held-out/);
  assert.doesNotMatch(io.lines[0]!,/Held-out threshold sweep/);
  assert.equal((io.lines[0]!.match(/Selected dev threshold/g) ?? []).length,1);
});
test('M40 recording identity contents and precision; no key or network required to replay',async t => {
  const dir = await mkdtemp(join(tmpdir(),'memory-record-')); t.after(()=>rm(dir,{recursive:true,force:true}));
  const env = {EMBEDDING_API_KEY:'sensitive-example-credential', EMBEDDING_BASE_URL:'https://example.test', EMBEDDING_MODEL:'fixture-model'};
  const replay = evalEmbedder('replay',{EMBEDDING_MODEL:env.EMBEDDING_MODEL},dir,offline);
  const text = 'redacted sample';
  await assert.rejects(replay.embed(text),{message:'replay_miss'});
  const vec = await evalEmbedder('record',env,dir,async () => Response.json({data:[{embedding:Array(1536).fill(.123456789)}]})).embed(text);
  const key = createHash('sha256').update(env.EMBEDDING_MODEL+'\n'+text).digest('hex');
  assert.deepEqual(await readdir(dir),[key + '.json']);
  const raw = await readFile(join(dir,key+'.json'),'utf8');
  assert.deepEqual(JSON.parse(raw),{key,model:env.EMBEDDING_MODEL,embedding:Array(1536).fill(.123457)});
  assert.ok(!raw.includes(text) && !raw.includes(env.EMBEDDING_API_KEY));
  assert.deepEqual(await replay.embed(text),vec);
  let calls = 0;
  for (const mode of ['record','live']) {
    const io = output();
    assert.equal(await runCli(['--embedder='+mode],{...env,EMBEDDING_API_KEY:''},io,async () => {calls++; return offline();}),2);
    assert.ok(!io.lines.join('').includes(env.EMBEDDING_API_KEY));
  }
  assert.equal(calls,0);
});
test('M41 repeated offline reports are byte identical and contain separate metrics tables', async t => {
  const dir = await mkdtemp(join(tmpdir(),'memory-report-')); t.after(()=>rm(dir,{recursive:true,force:true}));
  const read = (ext:string) => readFile(join(dir,'result.'+ext),'utf8');
  const run = () => runCli(['--set=all','--out='+join(dir,'result.md')],{},output(),offline);
  assert.equal(await run(),0);
  const md = await read('md'), json = await read('json');
  for (const s of ['local-hash-v1','## Dev','## Held-out','Recall@3','MRR','False-positive rate','Threshold','near-duplicate']) assert.ok(md.includes(s));
  assert.equal(await run(),0); assert.equal(await read('md'),md); assert.equal(await read('json'),json);
});
test('M42 run the exact memory CI command with fetch disabled',async t => {
  const dir = await mkdtemp(join(tmpdir(),'memory-offline-')); t.after(()=>rm(dir,{recursive:true,force:true}));
  const stub = join(dir,'offline.cjs'); await writeFile(stub,"globalThis.fetch = () => { throw new Error('offline'); };");
  const {stdout} = await promisify(execFile)('npm',['run','eval:memory:ci'],{env:{...process.env,NODE_OPTIONS:'--require='+stub}});
  assert.match(stdout,/## Held-out/);
});
