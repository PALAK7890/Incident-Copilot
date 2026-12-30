import type { Incident, IncidentDetail, Suspect } from './types';

import { draftErrors, validDraft, validIssue, type DraftProse } from './postmortem';

const messages = {
  ...draftErrors,
  forbidden: 'Your credential does not allow this action.',
  unauthorized: 'The project key was rejected.',
  repository_not_found: 'Could not verify that public GitHub repository.',
  linked: 'This project already has a repository.',
  not_found: 'Incident not found.',
  invalid_fix: 'Provide up to 4,000 characters of code without secrets.',
  stale_fix: 'The proposal changed or this incident was resolved. Refresh the incident.',
  unavailable_model: 'The server has no AI provider configured.',
  invalid_reply: 'No usable change was returned. Try a smaller snippet.',
  conflict: 'Analysis is already running',
  rate_limited: 'Too many requests. Try again shortly.',
  server: 'The incident service is unavailable.',
  network: 'Could not reach the endpoint. Check the address and allowed origin.',
  bad_response: 'The incident service returned an invalid response.',
};
export class ApiError extends Error {
  constructor(readonly code: keyof typeof messages, readonly retryAfterSeconds?: number,
    readonly currentVersion?: number, readonly existingIssue?: {url: string; number: number}) { super(messages[code]); }
}

function retrySeconds(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : undefined;
}

export function pollErrorMessage(error: unknown, delayMs: number) {
  if (error instanceof ApiError && error.code === 'rate_limited') {
    return 'Too many requests. Retrying in ' + Math.ceil(delayMs / 1000) + ' seconds.';
  }
  return error instanceof Error ? error.message : messages.network;
}

export function normalizeEndpoint(input: string) {
  const address = input.trim();
  if (!/^https?:\/\/[^/\s]/i.test(address) || /[\\\s]/.test(address))
    throw new Error('Enter a complete HTTP or HTTPS endpoint.');
  let url: URL;
  try { url = new URL(address); } catch { throw new Error('Enter a complete HTTP or HTTPS endpoint.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error('Use an HTTP or HTTPS endpoint without credentials, query or fragment.');
  return url.href.replace(/\/+$/, '');
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === 'string';
const nullableText = (v: unknown) => v == null || string(v);
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function isIncident(v: unknown): v is Incident {
  return record(v) && string(v.id) && !!v.id && string(v.message) && string(v.fingerprint)
    && ['open', 'investigating', 'resolved'].some(s => s === v.status)
    && string(v.firstSeen) && string(v.lastSeen) && Number.isInteger(v.eventCount) && number(v.eventCount) && v.eventCount >= 0;
}
function isSuspect(v: unknown): v is Suspect {
  if (!record(v)) return false;
  return number(v.rank) && string(v.commitSha) && string(v.message) && number(v.score)
    && [v.finalScore, v.deterministicScore, v.llmConfidence].every(n => n == null || number(n))
    && [v.nomination, v.llmReasoning, v.author, v.committedAt, v.htmlUrl].every(nullableText)
    && Array.isArray(v.evidence) && v.evidence.every(e => record(e) && (
      string(e.matchedRepoPath) && number(e.line) && string(e.file) && typeof e.lineMatched === 'boolean'
      || ['dependency_manifest', 'config_file'].some(kind => kind === e.reason) && Array.isArray(e.files) && e.files.every(string)))
    && (v.citations == null || Array.isArray(v.citations) && v.citations.every(e => record(e)
      && string(e.file) && (e.line == null || number(e.line))));
}
function isSimilar(v: unknown) {
  return record(v) && string(v.incidentId) && string(v.title) && ['open','resolved','investigating'].includes(String(v.status))
    && number(v.similarity) && typeof v.sameFingerprint === 'boolean' && number(v.eventCount) && string(v.lastSeen)
    && [v.resolvedAt, v.resolutionNote, v.fixCommitSha].every(nullableText);
}
function isDetail(v: unknown): v is IncidentDetail {
  if (!record(v) || !isIncident(v)) return false;
  const event = v.latestEvent;
  return Array.isArray(v.suspects) && v.suspects.every(isSuspect)
    && [v.analysisStatus, v.analysisError, v.analyzedAt, v.llmStatus, v.llmSummary, v.llmRootCause,
      v.llmError, v.rankedAt, v.embeddingStatus, v.embeddingError, v.regressionOf,
      v.resolutionNote, v.fixCommitSha, v.resolvedAt].every(nullableText)
    && [v.githubRepo, v.postmortemStatus].every(nullableText)
    && (v.similar === undefined || Array.isArray(v.similar) && v.similar.every(isSimilar))
    && (event === null || record(event) && string(event.id) && string(event.message)
      && string(event.stackTrace) && string(event.createdAt) && Array.isArray(event.frames)
      && (event.release === null || string(event.release))
      && (event.environment === null || string(event.environment)));
}
function checked<T>(v: unknown, guard: (data: unknown) => data is T) {
  if (!guard(v)) throw new ApiError('bad_response');
  return v;
}
type ListOptions = { status?: Incident['status']; limit?: number; offset?: number };
export function createApiClient(options: {endpoint: string; apiKey: string; fetch?: typeof fetch}) {
  const endpoint = normalizeEndpoint(options.endpoint);
  const transport = options.fetch ?? globalThis.fetch;
  async function request(path: string, method = 'GET', body?: object, markdown = false): Promise<unknown> {
    let res: Response;
    try {
      res = await transport(endpoint + path, {method, headers: {Authorization: 'Bearer ' + options.apiKey,
        ...(body ? {'Content-Type': 'application/json'} : {})}, ...(body ? {body: JSON.stringify(body)} : {}),
        redirect: 'error', credentials: 'omit', cache: 'no-store'});
    } catch { throw new ApiError('network'); }
    if (!res.ok) {
      if (res.status === 429) {
        let retry = retrySeconds(res.headers.get('Retry-After'));
        if (retry === undefined) {
          const payload: unknown = await res.json().catch(() => undefined);
          if (record(payload)) retry = retrySeconds(payload.retryAfterSeconds);
        }
        throw new ApiError('rate_limited', retry);
      }
      if (path.includes('/postmortem')) {
        const payload = await res.json().catch(() => null);
        if (record(payload) && string(payload.error) && Object.hasOwn(draftErrors, payload.error)) {
          const version = number(payload.currentVersion) && Number.isInteger(payload.currentVersion) ? payload.currentVersion : undefined;
          const issue = string(payload.url) ? {url:payload.url,number:Number(payload.url.split('/').pop())} : undefined;
          throw new ApiError(payload.error as keyof typeof draftErrors, undefined, version, validIssue(issue) ? issue : undefined);
        }
      }
      if(path.includes('/fix')) {
        if(res.status===400) throw new ApiError('invalid_fix');
        if(res.status===409) throw new ApiError('stale_fix');
        if(res.status===503) throw new ApiError('unavailable_model');
        if(res.status===502) throw new ApiError('invalid_reply');
      }
      if(path==='/access/repository'){
        if(res.status===404)throw new ApiError('repository_not_found');
        if(res.status===409)throw new ApiError('linked');
      }
      const codes = {401: 'unauthorized', 403:'forbidden', 404: 'not_found', 409: 'conflict'} as const;
      throw new ApiError(codes[res.status as keyof typeof codes] ?? (res.status >= 500 ? 'server' : 'bad_response'));
    }
    if (markdown) return res.blob();
    try { return await res.json(); } catch { throw new ApiError('bad_response'); }
  }
  async function listIncidents(params: ListOptions = {}) {
    const query = new URLSearchParams();
    for (const name of ['status', 'limit', 'offset'] as const) {
      if (params[name] !== undefined) query.set(name, String(params[name]));
    }
    const data = await request('/incidents' + (query.size ? '?' + query : ''));
    if (!record(data) || !Array.isArray(data.incidents)) throw new ApiError('bad_response');
    return data.incidents.map(row => checked(row, isIncident));
  }
  const path = (id: string) => '/incidents/' + encodeURIComponent(id);
  return {
    listIncidents,
    subscribe:(notify:()=>void)=>subscribe(endpoint,options.apiKey,transport,notify),
    logout:()=>request('/auth/logout','POST'),
    suggestFix:(id:string,original:string)=>request(path(id)+'/fix','POST',{original}),
    reviewFix:(id:string,choice:object)=>request(path(id)+'/fix/review','POST',choice),
    monitor:()=>request('/monitor'),
    access:()=>request('/access'),
    grant:(name:string,role:string,days:number)=>request('/access/keys','POST',{name,role,days}),
    revoke:(id:string)=>request('/access/keys/'+encodeURIComponent(id)+'/revoke','POST'),
    repository:(repository:string)=>request('/access/repository','POST',{repository}),
    archive:()=>request('/access/export','GET',undefined,true),
    ask:(id:string,question:string,history:string[],useModel:boolean)=>request(path(id)+'/ask','POST',{question,history,useModel}),
    async fetchAllIncidents(cap = 200) {
      const limit = Math.min(200, Math.max(0, Math.floor(cap)));
      const incidents: Incident[] = [];
      while (incidents.length < limit) {
        const size = Math.min(100, limit - incidents.length);
        const page = await listIncidents({limit: size, offset: incidents.length});
        incidents.push(...page.slice(0, size));
        if (page.length < size) break;
      }
      return incidents;
    },
    async getDraft(id: string) { return checked(await request(path(id) + '/postmortem'), validDraft); },
    async generateDraft(id: string, overwrite = false) {
      const data = await request(path(id) + '/postmortem','POST',overwrite ? {overwrite:true} : {});
      if (!record(data) || data.status !== 'pending') throw new ApiError('bad_response');
      return data.status;
    },
    async saveDraft(id: string, content: DraftProse, expectedVersion: number) {
      return checked(await request(path(id) + '/postmortem','PUT',{content,expectedVersion}), validDraft);
    },
    async downloadDraft(id: string) {
      return await request(path(id) + '/postmortem.md','GET',undefined,true) as Blob;
    },
    async createIssue(id: string) {
      return checked(await request(path(id) + '/postmortem/issues','POST',{confirm:true}),validIssue);
    },
    async getIncident(id: string) { return checked(await request(path(id)), isDetail); },
    async resolveIncident(id: string, body?: {note?: string; fixCommitSha?: string}) { return checked(await request(path(id) + '/resolve', 'POST', body), isIncident); },
    async analyzeIncident(id: string) {
      const data = await request(path(id) + '/analyze', 'POST');
      if (!record(data) || !string(data.incidentId) || !string(data.analysisStatus)) throw new ApiError('bad_response');
      return {incidentId: data.incidentId, analysisStatus: data.analysisStatus};
    },
  };
}

// The stream sends invalidations only, never keys or incident bodies. Polling
// remains active for browsers or intermediaries without streaming support.
export function subscribe(endpoint:string, key:string, transport:typeof fetch, notify:()=>void) {
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>;
  async function listen(){
    try{
      const res=await transport(endpoint+'/stream',{headers:{Authorization:'Bearer '+key},
        credentials:'omit',redirect:'error',signal:controller.signal,cache:'no-store'});
      if(res.status===401||res.status===403||res.status===404)return;
      if(!res.ok||!res.body)throw new Error();
      const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending='';
      while(!controller.signal.aborted){
        const {done,value}=await reader.read();
        if(done)break;
        pending+=value;
        if(pending.length>8192){await reader.cancel();break;}
        const parts=pending.split('\n\n');
        pending=parts.pop()!;
        if(parts.some(s=>s==='data: refresh'))notify();
      }
    } catch { /* reconnect below */ }
    if(!controller.signal.aborted)timer=setTimeout(listen,5000);
  }
  void listen();
  return ()=>{controller.abort();clearTimeout(timer);};
}
