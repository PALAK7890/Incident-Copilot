import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { logLevel } from '../src/config/operations.js';
import { createKey, hashKey } from '../src/keys.js';
import type { RequestLogOptions } from '../src/logging/request.js';

const origin = 'https://dashboard.example.test';
const project = '06cba616-2821-47eb-86e4-bb7e676e1d39';
const incident = '2ad78149-77c9-4bd4-8ae9-a9df8d20f075';
const timestamp = '2026-02-01T12:00:00.000Z';
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;

async function fixture(t: TestContext, logging: RequestLogOptions = {}, healthError?: Error) {
  const key = createKey();
  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (sql === 'SELECT 1' && healthError) throw healthError;
      if (sql.includes('api_key_hash') && sql.includes('project_access')) {
        return {rows: params[0] === hashKey(key) ? [{id: project}] : []};
      }
      if (sql.includes('p.github_repo AS repo')) {
        return {rows: [{id: incident, status: 'resolved', title: 'Demo', name: 'Demo'}], rowCount: 1};
      }
      return {rows: [], rowCount: 0};
    },
  } as unknown as Pool;
  const lines: string[] = [];
  const app = createApp(db, undefined, {corsOrigins: origin, logging: {
    level: 'info', sink: line => lines.push(line), now: () => new Date(timestamp), ...logging,
  }});
  const server = app.listen(0,'127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server,'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const request = (path: string, init?: RequestInit) => fetch('http://127.0.0.1:' + address.port + path, init);
  const auth = {Authorization:'Bearer ' + key};
  const records = () => lines.map(line => JSON.parse(line));
  return {request, auth, key, lines, records};
}

test('H11 emits one JSON record with a UTC timestamp and nonnegative integer duration', async t => {
  let tick = 100;
  const f = await fixture(t, {monotonicNow: () => tick += 1.75});
  const res = await f.request('/health');
  const id = res.headers.get('x-request-id');
  assert.match(id!, uuid);
  assert.deepEqual(f.records(), [{ts:timestamp, level:'info', msg:'request', requestId:id,
    method:'GET', route:'/health', status:200, durationMs:1}]);
});

test('H12 logs route templates for incident and postmortem requests and marks unmatched paths', async t => {
  const f = await fixture(t);
  for (const suffix of ['', '/postmortem', '/postmortem.md', '/unregistered/private-component']) {
    await f.request('/incidents/' + incident + suffix, {headers:f.auth});
  }
  assert.deepEqual(f.records().map(row => row.route),
    ['/incidents/:id', '/incidents/:id/postmortem', '/incidents/:id/postmortem.md', 'unmatched']);
  assert.doesNotMatch(f.lines.join(''), new RegExp(incident + '|private-component'));
});

test('H13 query strings, bodies and extra headers stay out of request records', async t => {
  const f = await fixture(t);
  const res = await f.request('/events?token=sekret', {method:'POST', headers:{
    ...f.auth, 'content-type':'application/json', 'x-note':'header-sentinel',
  }, body:JSON.stringify({stackTrace:'body-sentinel'})});
  assert.equal(res.status,400);
  assert.equal(f.records()[0].route,'/events');
  assert.doesNotMatch(f.lines.join(''), /sekret|body-sentinel|header-sentinel|Invalid event/);
});

test('H14 request records omit successful and rejected bearer credentials', async t => {
  const f = await fixture(t), invalid = createKey();
  assert.equal((await f.request('/incidents',{headers:f.auth})).status,200);
  assert.equal((await f.request('/incidents',{headers:{Authorization:'Bearer '+invalid}})).status,401);
  const output=f.lines.join('');
  assert.ok(!output.includes(invalid) && !output.includes(f.key));
  assert.doesNotMatch(output,/bearer|authorization/i);
});

test('H15 the project id appears only after authentication', async t => {
  const f=await fixture(t);
  await f.request('/health');
  await f.request('/incidents');
  await f.request('/incidents',{headers:f.auth});
  const [health,rejected,accepted]=f.records();
  assert.ok(!Object.hasOwn(health,'projectId') && !Object.hasOwn(rejected,'projectId'));
  assert.equal(accepted.projectId,project);
});

test('H16 preserves valid ids, replaces invalid ids and supports allowed browser origins', async t => {
  const f=await fixture(t);
  const credential='gsk_'+'s'.repeat(32);
  for (const value of ['client.ID_001-01','tiny','disallowed/characters','a'.repeat(65),credential]) {
    const res=await f.request('/health',{headers:{'x-request-id':value, Origin:origin}});
    const id=res.headers.get('x-request-id');
    if (value==='client.ID_001-01') assert.equal(id,value);
    else assert.match(id!,uuid);
    assert.equal(f.records().at(-1).requestId,id);
    assert.match(res.headers.get('access-control-expose-headers')!,/x-request-id/i);
  }
  const options=await f.request('/incidents',{method:'OPTIONS',headers:{
    Origin:origin, 'access-control-request-headers':'Authorization, x-request-id',
  }});
  assert.match(options.headers.get('access-control-allow-headers')!,/x-request-id/i);
  assert.match(options.headers.get('x-request-id')!,uuid);
  assert.ok(!f.lines.join('').includes(credential));
});

test('H17 emits a sanitized error record linked to the generic response', async t => {
  const f=await fixture(t,{},new TypeError('provider-message-sentinel'));
  const response=await f.request('/health');
  assert.equal(response.status,500);
  assert.deepEqual(await response.json(),{error:'Internal server error'});
  const records=f.records();
  assert.equal(records.length,2);
  assert.deepEqual(records.filter(row=>row.level==='error'),[{level:'error',msg:'unhandled_error',
    requestId:response.headers.get('x-request-id'), errorName:'TypeError'}]);
  assert.doesNotMatch(f.lines.join(''),/provider-message-sentinel|stack|TypeError:/);
  const custom=await fixture(t,{},Object.assign(new Error('message'),{name:'private-provider-name'}));
  await custom.request('/health');
  assert.equal(custom.records()[0].errorName,'Error');
  assert.doesNotMatch(custom.lines.join(''),/private-provider-name/);
});

test('H18 silent mode suppresses request and error lines while unknown levels default to info', async t => {
  const silent=await fixture(t,{level:logLevel({LOG_LEVEL:'silent'})}, new Error('private'));
  const response=await silent.request('/health');
  assert.match(response.headers.get('x-request-id')!,uuid);
  assert.deepEqual(silent.lines,[]);
  const fallback=await fixture(t,{level:logLevel({LOG_LEVEL:'unknown'})});
  await fallback.request('/health');
  assert.equal(fallback.records()[0].level,'info');
});
