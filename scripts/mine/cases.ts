import { createHash } from 'node:crypto';
import { redactSecrets } from '../../src/redact.js';
import { dropReasons, minedSchema, type Drop, type Funnel, type MinedCase } from '../../src/eval/mined/schema.js';
import { parseTraceHeader, type Trace } from './trace.js';
import type { StackFrame } from '../../src/fingerprint.js';

export const digest = (value:string | Buffer) => createHash('sha256').update(value).digest('hex');
export function stableJson(data:unknown) {
  return JSON.stringify(data, (_key,value) => value && typeof value==='object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])) : value) + '\n';
}

export type Outcome = {reason: Drop} | {kept:MinedCase};
export function buildCase(source:MinedCase['source'], trace: Trace, mapped:StackFrame[],
  commits:MinedCase['commits']):Outcome {
  if (!mapped.length) return {reason:'no_mappable_frame'};
  if (commits[source.culpritDistance]?.truncated) return {reason:'culprit_truncated'};
  const incident=parseTraceHeader(trace);
  const stack=[incident.title,...mapped.map(f=>'    at '+f.functionName+' ('+f.file+':'+f.line+':'+f.column+')')].join('\n');
  const id=source.repo.replace('/','--')+'--'+source.issueNumber;
  const kept=minedSchema.parse({id,title:incident.title,tag:'mined',bugClass:'mined',incident,stack,
    expectedCulprit:source.culpritSha,commits,source});
  const raw=stableJson(kept);
  if (redactSecrets(raw)!==raw || /(?:\/home\/|\/Users\/|[a-z]:\\+Users\\+|(?<![\w.+%-])[\w.+%-]+@[\w.-]+\.[a-z]{2,})/i.test(raw))
    throw new Error('unsafe case');
  return {kept};
}

export function newFunnel(date:string,queries:string[]):Funnel {
  return {date,queries,repositoriesExamined:0,repositoriesKept:0,repositories:[],issuesSeen:0,withTrace:0,
    withMergedFix:0,withDeletableSourceLines:0,kept:0,
    drops:Object.fromEntries(dropReasons.map(key=>[key,0])) as Funnel['drops']};
}

export function countOutcome(f:Funnel, result:Drop|'kept') {
  f.issuesSeen++;
  if (result==='kept') f.kept++;
  else f.drops[result]++;
  if (['not_bug','bot','no_trace'].includes(result)) return;
  f.withTrace++;
  if (['unlinked','unmerged'].includes(result)) return;
  f.withMergedFix++;
  if (['no_parent','no_source_lines','no_deleted_lines','too_many_lines'].includes(result)) return;
  f.withDeletableSourceLines++;
}

// Fisher-Yates with a fixed 32-bit linear congruential generator, independent of host RNG.
export function spotSample<T>(rows:readonly T[],seed=4242) {
  const result=[...rows];
  for (let i=result.length-1;i>0;i--) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const j=Math.floor((seed/2**32)*(i+1));
    [result[i],result[j]]=[result[j]!,result[i]!];
  }
  return result.slice(0,15);
}

export function spotcheck(cases:MinedCase[]) {
  const items=[...cases].sort((a,b)=>a.id<b.id?-1:1);
  return ['# Manual spot-check','',
    'Fisher–Yates shuffle of sorted case IDs with seed 4242 and a 32-bit linear congruential generator (1664525, 1013904223).',
    'The README must not claim hand verification until the verified by hand column is filled.','',
    '| Case | Issue | Fix | Culprit | Verified by hand |','| --- | --- | --- | --- | --- |',
    ...spotSample(items).map(({id,source:s})=>{
      const url='https://github.com/'+s.repo;
      return '| '+id+' | [#'+s.issueNumber+']('+url+'/issues/'+s.issueNumber+') | [fix]('+url+'/commit/'+s.fixSha+
        ') | [culprit]('+url+'/commit/'+s.culpritSha+') | |';
    }),''].join('\n');
}

export function notice(f:Funnel) {
  return ['# Source repositories','',
    'These public issue excerpts and commit diffs retain their upstream licenses. The case metadata links each excerpt to its source.','',
    ...f.repositories.filter(r=>r.kept).map(r=>'- ['+r.repo+'](https://github.com/'+r.repo+') — '+r.license),''].join('\n');
}
