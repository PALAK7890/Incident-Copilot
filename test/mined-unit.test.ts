import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { redactSecrets } from '../src/redact.js';
import { clean, parseTraceHeader, extractTraceBlock, mapFrames } from '../scripts/mine/trace.js';
import { capFiles, diffOf, isBulkCommit, isTestOrDocPath, isWhitespaceOnly, locateCulprit, pickCulprit,
  readCommit, selectFixLines, szzBlame, windowOf } from '../scripts/mine/history.js';
import { buildCase, countOutcome, newFunnel, spotSample, stableJson } from '../scripts/mine/cases.js';
import { github, parseIssue, resolveFix, timeline, tokenFrom } from '../scripts/mine/github.js';
import { funnelSchema, licenseAllowed, maxPatch, type MinedCase } from '../src/eval/mined/schema.js';
import { scenarioSchema } from '../src/eval/scenarios.js';

const stack='TypeError: broken\n at read (/app/node_modules/pkg/lib/a.js:2:1)\n at run (other.js:7:8)\n at b.js:8:4';
const trace=extractTraceBlock(stack)!;

function history(t:TestContext) {
  const dir=mkdtempSync(join(tmpdir(),'local-szz-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args:string[])=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:'pipe',
    env:{PATH:process.env.PATH,HOME:dir,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
  git('init','-q');
  git('config','user.name','Example Contributor');
  git('config','user.email','example@example.invalid');
  const write=(name:string,content:string)=>writeFileSync(join(dir,name),content+'\n');
  function commit(message:string) {
    git('add','.');
    git('commit','--allow-empty','-qm',message);
    return git('rev-parse','HEAD').trim();
  }
  write('index.js','function read() {\n  return missing;\n}');
  const a=commit('introduce error');
  return {a,git,write,commit,fix:()=>{
    write('index.js','function read() {\n  return 1;\n}');
    return commit('fix error');
  }};
}

test('S1 extract only the first qualifying V8 block in prose, fences, indentation and CRLF',()=>{
  const fence=String.fromCharCode(96).repeat(3);
  for (const block of [fence+'js\n'+stack+'\n'+fence,stack.replace(/^/gm,'    '),stack.replaceAll('\n','\r\n')]) {
    const found=extractTraceBlock('An explanation\n\n'+block+'\n\n'+stack.replace('broken','second'));
    assert.equal(found?.header,'TypeError: broken');
    assert.equal(found?.frames.length,3);
  }
  assert.equal(extractTraceBlock(stack.split('\n').slice(0,3).join('\n')),null);
  assert.equal(extractTraceBlock('the problem is at x.js:5:2'),null);
});

test('S2 exact package paths precede compiled fallbacks and unrelated frames disappear',()=>{
  const mapped=(file:string,paths:string[])=>mapFrames([{...trace.frames[0]!,file},...trace.frames.slice(1)],
    {packageName:'pkg',treePaths:new Set(paths)});
  assert.equal(mapped('node_modules/pkg/lib/a.js',['lib/a.js','src/a.ts'])[0]?.file,'lib/a.js');
  const rows=mapped('C:\\opt\\node_modules\\pkg\\lib\\a.js',['src/a.ts','other.js']);
  assert.equal(rows.length,1);assert.equal(rows[0]?.file,'src/a.ts');assert.equal(rows[0]?.inApp,true);
  assert.equal(mapped('node_modules/pkg/out/a.js',['src/a.tsx'])[0]?.file,'src/a.tsx');
  for (const path of ['node_modules/other/lib/a.js','node_modules/pkg/unknown.js','src/a.ts'])
    assert.deepEqual(mapped(path,['src/a.ts']),[]);
});

test('S3 trace headers redact credentials, accounts, email and home directories before truncation',()=>{
  const value='ghp_'+'q'.repeat(36);
  const result=parseTraceHeader({...trace,header:'Error: '+value+' /home/alice/x C:\\Users\\Sam\\y /Users/bob/z x@example.org @name '+ 'x'.repeat(350)});
  const encoded=stableJson({patch:clean('+const token = "sample";\n+return value;')});
  assert.equal(redactSecrets(encoded),encoded);
  assert.doesNotMatch(encoded,/sample/);
  assert.equal(result.errorType,'Error');
  assert.equal(result.message.length,300);
  assert.doesNotMatch(result.title,/ghp_|alice|Sam|bob|example.org|@name/);
});

test('S4 blame follows a changed line back through an unrelated commit',t=>{
  const h=history(t);h.write('other.js','unrelated()');
  const b=h.commit('unrelated'), c=h.fix();
  const fix=selectFixLines(diffOf(h.git,b,c));
  assert.deepEqual(fix.ranges,[{path:'index.js',start:2,end:2}]);
  const counts=szzBlame(h.git,b,fix.ranges);
  assert.deepEqual(pickCulprit(counts),{reason:null,culpritSha:h.a,culpritShare:1,blamedLines:1});
  assert.deepEqual(windowOf(h.git,b),[b,h.a]);
  assert.match(readCommit(h.git,h.a).files[0]!.patch,/missing/);
});

test('S5 blame ignores whitespace edits and excludes comment-only changes',t=>{
  const h=history(t);
  h.write('index.js','function read() {\n    return missing;\n}');
  const b=h.commit('reindent'), c=h.fix();
  const choice=locateCulprit(h.git,b,c);
  assert.equal(choice.reason,null);
  assert.equal(choice.culpritSha,h.a);
  assert.equal(isWhitespaceOnly('@@ -1 +1 @@\n-// old\n+/* new */'),true);
});

test('S6 require a dominant culprit',()=>{
  const vote=(n:number)=>pickCulprit(new Map([['a',n],['b',10-n]]),{minShare:0.6});
  assert.equal(vote(7).culpritShare,.7);
  assert.equal(vote(6).culpritSha,'a');
  assert.equal(vote(5).reason,'ambiguous_culprit');
});
test('S7 additions are excluded and 40 deleted lines is the cap',()=>{
  assert.equal(selectFixLines('--- /dev/null\n+++ b/f.ts\n@@ -0,0 +1 @@\n+new').reason,'no_deleted_lines');
  for (const n of [40,41]) {
    const diff='--- a/f.ts\n+++ b/f.ts\n@@ -1,'+n+' +0,0 @@\n'+'-line\n'.repeat(n);
    assert.equal(selectFixLines(diff).reason,n===40?null:'too_many_lines');
  }
});
test('S8 test and docs edits have no source lines',()=>{
  for(const path of ['test/x.ts','docs/page.tsx','a.spec.js','__tests__/x.js','lib/foo.test.mjs','build/a.ts']){
    assert.ok(isTestOrDocPath(path));
    assert.equal(selectFixLines('--- a/'+path+'\n+++ b/'+path+'\n@@ -1 +1 @@\n-x\n+y').reason,'no_source_lines');
  }
});
test('S9 bulk edits never receive blame',t=>{
  const h=history(t);
  for(let n=0;n<50;n++)h.write('file'+n,'change');
  h.write('index.js','function read() {\n  return other;\n}');
  const parent=h.commit('bulk'), fix=h.fix();
  assert.equal(isBulkCommit(50),false);assert.equal(isBulkCommit(51),true);
  assert.equal(locateCulprit(h.git,parent,fix).reason,'no_eligible_blame');
});
test('S10 an older culprit counts as out of window',t=>{
  const h=history(t);
  let parent=h.a;
  for(let i=0;i<30;i++)parent=h.commit('another change');
  const result=locateCulprit(h.git,parent,h.fix());
  assert.equal(result.reason,'out_of_window');
  const f=newFunnel('2026-01-01',[]);
  countOutcome(f,result.reason);
  assert.equal(f.drops.out_of_window,1);
});
test('S11 license allowlist is exact',()=>{
  for(const name of ['MIT','Apache-2.0','BSD-2-Clause','BSD-3-Clause','ISC'])assert.ok(licenseAllowed(name));
  for(const name of ['GPL-3.0','AGPL-3.0','NOASSERTION',null])assert.ok(!licenseAllowed(name));
});

test('S12 select human bug issues and resolve only merged fixes against the default branch',async()=>{
  const issue={number:7,labels:['bug'],state:'closed',user:{type:'User',login:'sample'},body:stack};
  assert.equal(parseIssue(issue)?.reason,null);
  assert.equal(parseIssue({...issue,labels:[]})?.reason,'not_bug');
  assert.equal(parseIssue({...issue,user:{...issue.user,type:'Bot'}})?.reason,'bot');
  assert.equal(parseIssue({...issue,pull_request:{}}),null);
  const events=[{event:'cross-referenced',source:{issue:{number:9,body:'Fixes #7',
    pull_request:{url:'https://api.github.com/repos/o/r/pulls/9'}}}},{event:'closed'}];
  const fix='a'.repeat(40), parent='b'.repeat(40);
  const api=github('synthetic',async(url,options)=>{
    assert.equal(options?.method,'GET');assert.equal(new URL(String(url)).origin,'https://api.github.com');
    const path=new URL(String(url)).pathname;
    if (path.endsWith('/timeline'))return Response.json(events);
    if (path.endsWith('/pulls/9'))return Response.json({merged:true,merge_commit_sha:fix,base:{ref:'main'}});
    if (path.endsWith('/commits/'+fix))return Response.json({sha:fix,parents:[{sha:parent},{sha:'c'.repeat(40)}]});
    throw new Error('unexpected request');
  });
  assert.deepEqual(await api.closing('o/r','main',7),{fix,parent});
  const unmerged=async()=>({merged:false,merge_commit_sha:fix,base:{ref:'main'}});
  assert.deepEqual(await resolveFix(timeline(events,'o/r',7),'main',unmerged),{reason:'unmerged'});
  assert.deepEqual(await resolveFix(timeline(events,'o/r',8),'main',unmerged),{reason:'unlinked'});
  const reopened=timeline([...events,{event:'reopened'},{event:'closed'}],'o/r',7);
  assert.deepEqual(await resolveFix(reopened,'main',unmerged),{reason:'unlinked'});
  const direct=timeline([{event:'closed',commit_id:fix}],'o/r',7);
  assert.deepEqual(await resolveFix(direct,'main',unmerged),{fix});
});

test('S13 all outcomes reconcile at every stage',()=>{
  const f=newFunnel('2026-01-01',['sample']);
  for(const reason of ['kept','bot','unmerged','no_deleted_lines','ambiguous_culprit'] as const)countOutcome(f,reason);
  f.repositoriesExamined=f.repositoriesKept=1;
  f.repositories.push({repo:'o/r',license:'MIT',kept:1,issuesSeen:5,dropReason:null});
  assert.equal(funnelSchema.parse(f).issuesSeen,5);
  f.drops.bot++;
  assert.equal(funnelSchema.safeParse(f).success,false);
});

function inputs(t:TestContext) {
  const h=history(t), commit=readCommit(h.git,h.a);
  const source:MinedCase['source']={repo:'o/r',license:'ISC',issueNumber:3,fixSha:h.fix(),culpritSha:h.a,
    culpritDistance:0,blamedLines:1,culpritShare:1};
  const frames=[{...trace.frames[0]!,file:'index.js'}];
  return {source,commit,frames};
}
test('S14 stable serialization, schema validation and seeded sampling',t=>{
  const {source,commit,frames}=inputs(t);
  const create=()=>buildCase(source,trace,frames,[commit]);
  const value=create();
  assert.ok('kept' in value);
  assert.equal(stableJson(value),stableJson(create()));
  assert.equal(scenarioSchema.parse(value.kept).expectedCulprit,source.culpritSha);
  assert.doesNotMatch(stableJson(value),/Example Contributor|example.invalid/);
  const ids=Array.from({length:25},(_,i)=>i);
  assert.deepEqual(spotSample(ids),spotSample(ids,4242));
  assert.equal(new Set(spotSample(ids)).size,15);
});
test('S15 truncated culprit content disqualifies a case and all other caps are explicit',t=>{
  const {source,commit,frames}=inputs(t);
  const large={...commit.files[0]!,patch:'a'.repeat(maxPatch+1)};
  const capped=capFiles([large]);
  assert.deepEqual(buildCase(source,trace,frames,[{...commit,...capped}]),{reason:'culprit_truncated'});
  const other={...commit,...capped,firstParent:commit.sha,sha:'e'.repeat(40)};
  const result=buildCase({...source,culpritDistance:1},trace,frames,[other,commit]);
  assert.ok('kept' in result);
  assert.equal(result.kept.commits[0]?.files[0]?.truncated,true);
  assert.equal(result.kept.commits[0]?.files[0]?.patch.length,maxPatch);
  assert.equal(capFiles(Array(26).fill(commit.files[0])).files.length,25);
});
test('S16 stop at the rate limit without retrying and resume from cached pages',async()=>{
  assert.equal(tokenFrom({}),undefined);
  assert.equal(tokenFrom({GH_TOKEN:' ',GH_READ_TOKEN:'synthetic'}),'synthetic');
  let calls=0;
  const cache=new Map<string,unknown>();
  const api=github('synthetic',async()=>{
    calls++;
    return Response.json({items:[],incomplete_results:false},{headers:{'x-ratelimit-remaining':'0'}});
  },{read:k=>cache.get(k),write:(k,v)=>cache.set(k,v)});
  await assert.rejects(api.search(['example']),/Partial run: GitHub rate limit/);
  assert.equal(calls,1);
  assert.deepEqual(await api.search(['example']),[]);
  assert.equal(calls,1);
  const limited=github('synthetic',async()=>{calls++;return new Response(null,{status:429});});
  await assert.rejects(limited.search(['example']),/Partial run/);
  assert.equal(calls,2);
});
