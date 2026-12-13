import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseAnalysisFrames } from '../src/fingerprint.js';
import { redactSecrets } from '../src/redact.js';
import { scenarioSchema } from '../src/eval/scenarios.js';
import { baselinePath, directory, readEvidence, verifyBytes } from '../src/eval/mined/evidence.js';
import { dropReasons, licenseAllowed, maxBytes, maxFiles, maxPatch } from '../src/eval/mined/schema.js';
import { spotSample } from '../scripts/mine/cases.js';

const options = {skip:!existsSync(join(directory,'fixtures')) && 'eval/mined/fixtures does not exist yet. Awaiting the first frozen mining run.'};
const read=(file:string)=>readFileSync(join(directory,file),'utf8');

test('S17 unique mined cases validate and preserve first-parent order and culprit position',options,()=>{
  const {cases}=readEvidence();
  assert.equal(new Set(cases.map(c=>c.id)).size,cases.length);
  for (const item of cases) {
    const s=scenarioSchema.parse(item);
    assert.equal(s.tag,'mined');
    assert.equal(s.commits[item.source.culpritDistance]?.sha,s.expectedCulprit);
    for(let i=1;i<item.commits.length;i++) assert.equal(item.commits[i-1]!.firstParent,item.commits[i]!.sha);
  }
});

test('S18 in-app frames only, no identity fields, home paths, emails or credentials',options,()=>{
  for(const c of readEvidence().cases) {
    const frames=parseAnalysisFrames(c.stack);
    assert.ok(frames.length && frames.every(f=>f.inApp),c.id);
    const raw=read('fixtures/'+c.id+'.json');
    assert.ok(redactSecrets(raw)===raw,c.id);
    assert.ok(!/(?:\/(?:Users|home)\/|[a-z]:\\+Users\\+|(?<![\w.+%-])[\w.+%-]+@[\w.-]+\.[a-z]{2,}|"author(?:Name)?"\s*:)/i.test(raw),c.id);
    assert.ok(c.commits.every(commit=>!('author' in commit)),c.id);
  }
});

test('S19 verify manifest and protocol hashes and identify changed bytes by file name',options,()=>{
  const {manifest}=readEvidence();
  for(const [name,hash] of Object.entries(manifest.files)){
    const changed=Buffer.from(read(name)+' ');
    assert.throws(()=>verifyBytes(name,changed,hash),e=>e instanceof Error && e.message.includes(name));
  }
});

test('S20 preregistration precedes code, and the freeze precedes the baseline',options,t=>{
  const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8',stdio:'pipe'}).trim();
  try { if(git('rev-parse','--is-shallow-repository')==='true')return t.skip('Full git history unavailable'); }
  catch { return t.skip('Git history unavailable'); }
  const first=(path:string)=>git('log','--diff-filter=A','--format=%H','--',path).split('\n').at(-1)!;
  const protocol=first('eval/mined/PROTOCOL.md'),code=first('scripts/mine'),freeze=first('eval/mined/fixtures');
  assert.ok(protocol && code && protocol!==code);
  git('merge-base','--is-ancestor',protocol,code);
  if (!freeze || !existsSync(baselinePath)) return t.skip('Fixture or baseline commit is still pending');
  const baseline=first(baselinePath);
  if(!baseline) return t.skip('The first baseline has not been committed yet');
  assert.notEqual(freeze,baseline);
  git('merge-base','--is-ancestor',freeze,baseline);
  assert.equal(git('log','--format=%H',freeze+'..HEAD','--','eval/mined/fixtures'),'');
});

test('S21 notices name all upstream sources and allowed licenses',options,()=>{
  const notice=read('NOTICE.md');
  for(const {source} of readEvidence().cases) {
    assert.ok(licenseAllowed(source.license));
    assert.ok(notice.split('\n').some(line=>line.includes(source.repo) && line.includes(source.license)));
  }
});

test('S22 file and patch caps and total published bytes are bounded',options,()=>{
  const total=readdirSync(directory,{recursive:true,encoding:'utf8'}).reduce((n,file)=>{
    const stat=statSync(join(directory,file));
    return n+(stat.isFile()?stat.size:0);
  },0);
  assert.ok(total<=maxBytes);
  for (const item of readEvidence().cases) for(const c of item.commits) {
    assert.ok(c.files.length<=maxFiles);
    assert.equal(Boolean(c.truncated),c.fileCount>maxFiles || c.files.some(f=>f.truncated));
    for(const f of c.files) {
      assert.ok(f.patch.length<=maxPatch);
      assert.equal(Boolean(f.truncated),(f.originalLength ?? 0)>maxPatch);
    }
  }
});

test('S23 reconcile the funnel and the reproducible spot-check selection',options,()=>{
  const {cases,funnel}=readEvidence();
  assert.equal(funnel.kept,cases.length);
  assert.equal(funnel.issuesSeen,cases.length+dropReasons.reduce((n,key)=>n+funnel.drops[key],0));
  const lines=read('SPOTCHECK.md').split('\n').filter(l=>l.startsWith('| ') && l.includes('/issues/'));
  const selected=lines.map(l=>l.split('|')[1]!.trim());
  assert.equal(new Set(selected).size,Math.min(15,cases.length));
  assert.deepEqual(selected,spotSample(cases.map(c=>c.id).sort()));
});
