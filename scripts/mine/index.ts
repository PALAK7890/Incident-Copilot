import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { funnelSchema, licenseAllowed, maxBytes, repoName, type Funnel, type MinedCase } from '../../src/eval/mined/schema.js';
import { buildCase, countOutcome, digest, newFunnel, notice, spotcheck, stableJson, type Outcome } from './cases.js';
import { github, PartialRun, searchQueries, tokenFrom, type Cache, type Issue } from './github.js';
import { locateCulprit, readCommit, type RunGit } from './history.js';
import { mapFrames } from './trace.js';

const root='eval/mined';
const cacheDir=join(root,'.cache');
const protocol=join(root,'PROTOCOL.md');

function cacheFor(token:string):Cache {
  const path=(key:string)=>join(cacheDir,digest(key)+'.json');
  mkdirSync(cacheDir,{recursive:true,mode:0o700});
  return {
    read(key){ return existsSync(path(key)) ? JSON.parse(readFileSync(path(key),'utf8')) : undefined; },
    write(key,value){
      const bytes=stableJson(value);
      if (bytes.includes(token)) throw new Error('credential in input');
      writeFileSync(path(key)+'.tmp',bytes,{mode:0o600});
      renameSync(path(key)+'.tmp',path(key));
    },
  };
}

// Anonymous HTTPS only. Never inherit API credentials, credential helpers, external diffs or shell commands.
function gitAt(cwd:string):RunGit {
  return (...args)=>execFileSync('git',['-c','core.quotePath=false','-c','credential.helper=',
    '-c','http.followRedirects=false','--literal-pathspecs',...args],{
    cwd,encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:128*1024*1024,
    env:{PATH:process.env.PATH,HOME:cwd,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
      GIT_TERMINAL_PROMPT:'0',GIT_ALLOW_PROTOCOL:'https',LC_ALL:'C'},
  });
}

function onDefaultBranch(git:RunGit,sha:string) {
  try { git('merge-base','--is-ancestor',sha,'HEAD'); return true; }
  catch (error) {
    const failure=error as {status?:number;stderr?:string};
    if (failure.status===1 || /Not a valid commit name|Not a valid object name/.test(failure.stderr ?? '')) return false;
    throw error;
  }
}

async function inspect(api:ReturnType<typeof github>, repository:Funnel['repositories'][number],
  branch:string, issue:Issue, open:()=>RunGit):Promise<Outcome> {
  if (issue.reason || !issue.trace) return {reason:issue.reason ?? 'no_trace'};
  const {repo,license}=repository;
  const close=await api.closing(repo,branch,issue.number);
  if (close.reason) return {reason:close.reason};
  const {parent,fix}=close;
  if (!parent) return {reason:'no_parent'};
  const git=open();
  if (!onDefaultBranch(git,fix)) return {reason:'unmerged'};
  const result=locateCulprit(git,parent,fix);
  if (result.reason) return {reason:result.reason};
  const treePaths=new Set(git('ls-tree','-r','--name-only','-z',parent).split('\0'));
  let packageName='';
  if (treePaths.has('package.json')) {
    const json=git('show',parent+':package.json');
    try {
      const pkg=JSON.parse(json);
      if (typeof pkg?.name==='string') packageName=pkg.name;
    } catch { /* A malformed package manifest cannot identify in-package frames. */ }
  }
  const frames=mapFrames(issue.trace.frames,{packageName,treePaths});
  if (!frames.length) return {reason:'no_mappable_frame'};
  const {culpritSha,culpritDistance,blamedLines,culpritShare}=result;
  return buildCase({repo,license,issueNumber:issue.number,fixSha:fix,culpritSha,culpritDistance,blamedLines,culpritShare},
    issue.trace,frames,result.window.map(sha=>readCommit(git,sha)));
}

async function collect(api:ReturnType<typeof github>,cache:Cache,date:string) {
  const funnel=newFunnel(date,searchQueries(date));
  const cases:MinedCase[]=[];
  for (const item of await api.search(funnel.queries)) {
    const repo=item.full_name, license=item.license?.spdx_id;
    if (!repoName.test(repo) || !licenseAllowed(license) || item.private) throw new Error('invalid repository');
    const row:Funnel['repositories'][number]={repo,license,issuesSeen:0,kept:0,dropReason:null};
    funnel.repositories.push(row);
    funnel.repositoriesExamined++;
    const issues=api.bugs(repo);
    const initial:Issue[]=[];
    while (initial.length<30) {
      const next=await issues.next();
      if (next.done) break;
      initial.push(next.value);
    }
    if (initial.length<30) { row.dropReason='fewer_than_30_closed_bugs'; continue; }
    async function* candidates() { yield* initial; yield* issues; }
    const dir=mkdtempSync(join(tmpdir(),'incident-history-'));
    let git:RunGit | undefined;
    function open() {
      if (!git) {
        gitAt(dir)('clone','--filter=blob:none','--no-checkout','--no-tags','--','https://github.com/'+repo+'.git','history');
        git=gitAt(join(dir,'history'));
      }
      return git;
    }
    const before=funnel.withTrace;
    try {
      for await (const issue of candidates()) {
        const key=repo+'#'+issue.number;
        const saved=cache.read(key) as Outcome | undefined;
        const result=saved ?? await inspect(api,row,item.default_branch,issue,open);
        if (!saved) cache.write(key,result);
        row.issuesSeen++;
        countOutcome(funnel,'kept' in result?'kept':result.reason);
        if ('kept' in result) { cases.push(result.kept); row.kept++; }
        if (cases.length===25) break;
      }
    } finally { rmSync(dir,{recursive:true,force:true}); }
    if (row.kept) funnel.repositoriesKept++;
    else row.dropReason=funnel.withTrace===before?'no_trace':'no_eligible_cases';
    if (cases.length===25) break;
  }
  return {cases,funnel:funnelSchema.parse(funnel)};
}

function publish(cases:MinedCase[],funnel:Funnel,protocolHash:string,token:string) {
  const data=new Map(cases.map(c=>['fixtures/'+c.id+'.json',stableJson(c)]));
  if (data.size!==cases.length || cases.length!==funnel.kept) throw new Error('invalid case counts');
  const files=Object.fromEntries([...data].map(([name,raw])=>[name,digest(raw)]));
  data.set('manifest.json',stableJson({files,protocolHash,date:funnel.date,
    tools:{node:process.version,git:gitAt(process.cwd())('--version').trim()}}));
  data.set('funnel.json',stableJson(funnel));
  data.set('NOTICE.md',notice(funnel));
  data.set('SPOTCHECK.md',spotcheck(cases));
  const bytes=[...data.values()].reduce((n,s)=>n+Buffer.byteLength(s),readFileSync(protocol).length);
  if (bytes>maxBytes) throw new PartialRun('Partial run: output exceeds 15 MiB. No cases published. Review the protocol before retrying.');
  if ([...data.values()].some(value=>value.includes(token))) throw new Error('credential in output');
  const stage=mkdtempSync(join(cacheDir,'publish-'));
  mkdirSync(join(stage,'fixtures'));
  for (const [name,raw] of data) writeFileSync(join(stage,name),raw);
  for (const name of ['manifest.json','funnel.json','NOTICE.md','SPOTCHECK.md','fixtures'])
    renameSync(join(stage,name),join(root,name));
  rmSync(cacheDir,{recursive:true,force:true});
}

async function main() {
  const token=tokenFrom(process.env);
  if (!token) { console.error('Set GH_TOKEN or GH_READ_TOKEN to a read-only GitHub token before running npm run mine.'); return 2; }
  if (['fixtures','manifest.json','funnel.json','NOTICE.md','SPOTCHECK.md'].some(name=>existsSync(join(root,name)))) {
    console.error('Mined output already exists. Refusing to overwrite the frozen set.'); return 2;
  }
  const hash=digest(readFileSync(protocol));
  const cache=cacheFor(token);
  const state=cache.read('run') as {date:string;hash:string} | undefined;
  if (state && state.hash!==hash) throw new PartialRun('Protocol changed since the partial run. Cannot resume.');
  const date=state?.date ?? new Date().toISOString().slice(0,10);
  cache.write('run',{date,hash});
  const {cases,funnel}=await collect(github(token,fetch,cache),cache,date);
  publish(cases,funnel,hash,token);
  console.log('Kept '+cases.length+' cases from '+funnel.issuesSeen+' issues. Commit the raw outputs before scoring.');
  return 0;
}

if (import.meta.url===pathToFileURL(process.argv[1] ?? '').href) {
  try { process.exitCode=await main(); }
  catch (error) {
    console.error(error instanceof PartialRun ? error.message :
      'Partial run: Git, network or input validation failed. Cached progress retained. Check access and resume with npm run mine.');
    process.exitCode=1;
  }
}
