import { z } from 'zod';
import { licenseAllowed, licenses, repoName, sha, type Drop } from '../../src/eval/mined/schema.js';
import { extractTraceBlock } from './trace.js';

export class PartialRun extends Error {}
export interface Cache {
  read(key:string):unknown;
  write(key:string,value:unknown):void;
}

export function tokenFrom(env:NodeJS.ProcessEnv) {
  return env.GH_TOKEN?.trim() || env.GH_READ_TOKEN?.trim();
}

// Keep only the fields used for selection. Never cache headers, issue prose or accounts.
const repo = z.object({full_name:z.string().regex(repoName), default_branch:z.string(), private:z.boolean(),
  archived:z.boolean(),fork:z.boolean(),stargazers_count:z.number(),license:z.object({spdx_id:z.string().nullable()}).nullable()});
const issue = z.object({number:z.int().positive(), state:z.string(), body:z.string().nullish(),
  labels:z.array(z.union([z.string(),z.object({name:z.string()})])),pull_request:z.unknown().optional(),
  user:z.object({type:z.string(),login:z.string()}).nullish()});
export function parseIssue(raw: unknown) {
  const i=issue.parse(raw);
  if (i.pull_request) return null;
  const isBug = i.state === 'closed' && i.labels.some(l => (typeof l==='string'?l:l.name).toLowerCase()==='bug');
  const bot = i.user?.type==='Bot' || /\[bot\]$/i.test(i.user?.login ?? '');
  const trace = isBug && !bot ? extractTraceBlock(i.body ?? '') : null;
  return {number:i.number,isBug,trace,reason:!isBug?'not_bug':bot?'bot':trace?null:'no_trace'} as const;
}
export type Issue = NonNullable<ReturnType<typeof parseIssue>>;

const timelineEntry = z.object({
  event:z.string(),commit_id:sha.nullish(),commit_url:z.string().nullish(),
  source:z.object({issue:z.object({number:z.int().positive(),pull_request:z.object({url:z.string()}).optional(),
    body:z.string().nullish()}).optional()}).nullish(),
});
export function timeline(raw:unknown, name:string, number:number) {
  const prefix='https://api.github.com/repos/'+name+'/';
  return z.array(timelineEntry).parse(raw).flatMap(e=>{
    const link=e.source?.issue;
    const pr=link && link.pull_request?.url===prefix+'pulls/'+link.number ? link.number : null;
    if (e.event==='closed') {
      const commit=e.commit_id && (!e.commit_url || e.commit_url===prefix+'commits/'+e.commit_id) ? e.commit_id : null;
      return [{event:e.event,commit,pr}];
    }
    if (e.event==='reopened') return [{event:e.event,commit:null,pr:null}];
    if (e.event==='cross-referenced' && pr) {
      const reference = new RegExp('\\b(?:fix(?:es|ed)?|clos(?:e[sd]?)|resolv(?:e[sd]?))\\s+(?:'+
        name.replaceAll('.','\\.')+')?#'+number+'\\b','i');
      if (reference.test(link?.body ?? '')) return [{event:e.event,commit:null,pr}];
    }
    return [];
  });
}

const prInfo=z.object({merged:z.boolean(),merge_commit_sha:sha.nullable(),base:z.object({ref:z.string()})});
export async function resolveFix(events:ReturnType<typeof timeline>, branch:string,
  pull:(n:number)=>Promise<z.infer<typeof prInfo>|null>):Promise<{fix:string}|{reason:Drop}> {
  const last = events.map(e => e.event==='closed' || e.event==='reopened').lastIndexOf(true);
  const closed=events[last];
  if (closed?.event!=='closed') return {reason:'unlinked'};
  if (closed.commit) return {fix:closed.commit};
  // A link from an earlier close must not be reused if the issue was reopened.
  const previous=events.slice(0,last);
  const since=previous.map(e=>e.event).lastIndexOf('reopened')+1;
  const links=previous.slice(since).filter(e=>e.event==='cross-referenced');
  const num=closed.pr ?? (links.length===1 ? links[0]!.pr : null);
  if (!num) return {reason:'unlinked'};
  const pr=await pull(num);
  return pr?.merged && pr.base.ref===branch && pr.merge_commit_sha ? {fix:pr.merge_commit_sha} : {reason:'unmerged'};
}

export function searchQueries(date:string) {
  const since=new Date(date);
  since.setUTCFullYear(since.getUTCFullYear()-1);
  return ['JavaScript','TypeScript'].flatMap(language=>licenses.map(id=>
    'is:public archived:false fork:false stars:300..30000 pushed:>='+since.toISOString().slice(0,10)+
    ' language:'+language+' license:'+id.toLowerCase()));
}

export function github(token:string, fetchImpl:typeof fetch = fetch, cache?:Cache) {
  async function get<T>(path:string, project:(data:unknown)=>T):Promise<T> {
    const saved=cache?.read(path);
    if (saved!==undefined) return saved as T;
    const response=await fetchImpl('https://api.github.com'+path,{
      method:'GET',redirect:'error',signal:AbortSignal.timeout(45_000),
      headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','User-Agent':'Incident-Copilot-miner'},
    });
    const exhausted=response.headers.get('x-ratelimit-remaining')==='0';
    const stop=()=>{
      const reset=Number(response.headers.get('x-ratelimit-reset'));
      const wait=response.headers.get('retry-after');
      const resume=wait ? ' in '+Number(wait)+' seconds' : reset ? ' after '+new Date(reset*1000).toISOString() : ' after reset';
      throw new PartialRun('Partial run: GitHub rate limit reached. Resume'+resume+' with npm run mine.');
    };
    if (response.status===429 || (exhausted && !response.ok) ||
        (response.status===403 && response.headers.has('retry-after'))) stop();
    if (response.status===403)
      throw new PartialRun('Partial run: GitHub denied access or imposed a secondary rate limit. Check permissions and resume later with npm run mine.');
    if (!response.ok && response.status!==404)
      throw new PartialRun('Partial run: GitHub returned HTTP '+response.status+'. Check access and resume with npm run mine.');
    const result=project(response.status===404?null:await response.json());
    cache?.write(path,result);
    if (exhausted) stop();
    return result;
  }

  async function search(queries:string[]) {
    const found=new Map<string,z.infer<typeof repo>>();
    for (const query of queries) {
      // Each sorted query supplies 100 candidates. Only the first 40 across all queries can be examined.
      const items=await get('/search/repositories?'+new URLSearchParams({q:query,sort:'stars',order:'desc',per_page:'100'}),data=>{
        const result=z.object({incomplete_results:z.boolean(),items:z.array(repo)}).parse(data);
        if (result.incomplete_results) throw new PartialRun('Partial run: incomplete GitHub search. Resume with npm run mine.');
        return result.items;
      });
      for (const r of items) if (!r.private && !r.archived && !r.fork && licenseAllowed(r.license?.spdx_id))
        found.set(r.full_name,r);
    }
    return [...found.values()].sort((a,b)=>b.stargazers_count-a.stargazers_count ||
      (a.full_name<b.full_name?-1:1)).slice(0,40);
  }

  async function* bugs(name:string) {
    const seen=new Set<number>();
    for (let page=1;;page++) {
      const result=await get('/repos/'+name+'/issues?state=closed&labels=bug&sort=created&direction=desc&per_page=100&page='+page,
        data=>{
          const rows=z.array(z.unknown()).parse(data);
          return {full:rows.length===100,items:rows.map(parseIssue).filter(i=>i!==null)};
        });
      for (const item of result.items) if (item.isBug && !seen.has(item.number)) {
        seen.add(item.number);
        yield item;
      }
      if (!result.full) return;
    }
  }

  async function closing(name:string, branch:string, number:number) {
    const prefix='/repos/'+name;
    const events:ReturnType<typeof timeline>=[];
    for (let page=1;;page++) {
      const batch=await get(prefix+'/issues/'+number+'/timeline?per_page=100&page='+page, data=>{
        const rows=z.array(z.unknown()).parse(data ?? []);
        return {full:rows.length===100,events:timeline(rows,name,number)};
      });
      events.push(...batch.events);
      if (!batch.full) break;
    }
    const resolved=await resolveFix(events,branch,n=>get(prefix+'/pulls/'+n,data=>prInfo.nullable().parse(data)));
    if ('reason' in resolved) return resolved;
    const commit=await get(prefix+'/commits/'+resolved.fix, data=>
      z.object({sha,parents:z.array(z.object({sha}))}).nullable().parse(data));
    if (!commit || commit.sha!==resolved.fix) return {reason:'unmerged'} as const;
    return {fix:commit.sha,parent:commit.parents[0]?.sha};
  }
  return {search,bugs,closing};
}
