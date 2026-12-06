import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { IssueWriter } from '../../src/postmortem/issues.js';
import { runPostmortemOnce } from '../../src/postmortem/generate.js';
import { incidentFixture, unlimited } from './incident-fixture.js';

export const database = {skip:!process.env.DATABASE_URL && 'Set DATABASE_URL to run PostgreSQL checks'};
export const prose = {summary:'Observed failure', impact:'Not measured.',rootCause:'Undetermined.',
  contributingFactors:[],actionItems:[{title:'Check the fix',owner:null,priority:'high'}]};
export async function pmFixture(t: TestContext, issues?: IssueWriter) {
  const f = await incidentFixture(t,undefined,{limits:unlimited,issues});
  const key = await f.project();
  let sequence=0;
  async function incident({owner=key,resolved=true,title='Error '+String.fromCharCode(65+sequence++),note='Fixed',fixSha='abc1234'}={}) {
    const event=await f.request('/events',owner,'POST',{message:title,stackTrace:'TypeError: crash\n    at pay (src/pay.ts:3:1)',release:'v2'});
    assert.equal(event.status,201);
    const {incidentId:id}=await event.json() as {incidentId:string};
    if (resolved) assert.equal((await f.request('/incidents/'+id+'/resolve',owner,'POST',{note,fixCommitSha:fixSha})).status,200);
    return id;
  }
  const pm = (id: string,method='GET',body?: object,owner=key,suffix='') =>
    f.request('/incidents/'+id+'/postmortem'+suffix,owner,method,body);
  const config={dailyLimit:20,model:'test-model',maxChars:24000};
  const deps={db:f.db,config,llm:{complete: async () => JSON.stringify(prose)}};
  async function draft(id: string) {
    const response=await pm(id); assert.equal(response.status,200); return response.json();
  }
  async function ready(id: string) {
    assert.equal((await pm(id,'POST')).status,202); await runPostmortemOnce(deps); return draft(id);
  }
  return {...f,key,incident,pm,deps,draft,ready};
}
export async function expectError(response: Response,status: number,error: string) {
  assert.equal(response.status,status); const data=await response.json(); assert.equal(data.error,error); return data;
}
