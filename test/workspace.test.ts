import test from 'node:test';
import assert from 'node:assert/strict';
import { incidentFixture, unlimited } from './support/incident-fixture.js';
import { checkPulses, dispatchAlerts } from '../src/monitor.js';
import { restore } from '../src/restore-history.js';
import { hashKey } from '../src/keys.js';

const database = { skip: !process.env.DATABASE_URL };
const event = {
  message: 'TimeoutError: Checkout',
  stackTrace: 'TimeoutError: Checkout\n    at buy (/app/src/buy.js:18:4)',
  service: 'checkout',
  environment: 'staging',
  dependencies: ['billing'],
  release: 'abcdef1',
};

test('scoped access is revocable, expires and cannot cross projects', database, async (t) => {
  const f = await incidentFixture(t),
    owner = await f.project(),
    other = await f.project();
  const grant = async (role: string) => {
    const r = await f.request('/access/keys', owner, 'POST', { name: 'agent', role, days: 2 });
    assert.equal(r.status, 201);
    return r.json();
  };
  const viewer = await grant('viewer'),
    sdk = await grant('ingest'),
    responder = await grant('responder');
  const send = (key: string) => f.request('/events', key, 'POST', event);
  assert.equal((await send(viewer.apiKey)).status, 403);
  assert.equal((await send(responder.apiKey)).status, 403);
  assert.equal((await f.request('/incidents', sdk.apiKey)).status, 403);
  assert.equal((await f.request('/access/export', viewer.apiKey)).status, 403);
  const { incidentId } = await (await send(sdk.apiKey)).json();
  assert.equal((await f.request('/incidents', viewer.apiKey)).status, 200);
  const resolve = '/incidents/' + incidentId + '/resolve';
  assert.equal((await f.request(resolve, viewer.apiKey, 'POST')).status, 403);
  assert.equal((await f.request(resolve, responder.apiKey, 'POST')).status, 200);
  const path = '/access/keys/' + viewer.id + '/revoke';
  assert.equal((await f.request(path, other, 'POST')).status, 404);
  assert.equal((await f.request(path, owner, 'POST')).status, 200);
  assert.equal((await f.request('/incidents', viewer.apiKey)).status, 401);
  await f.db.query("UPDATE project_access SET expires_at=now()-interval '1 minute'");
  assert.equal((await send(sdk.apiKey)).status, 401);
  const result = await (await f.request('/access', owner)).json();
  assert.equal(result.audit.length, 4);
  assert.ok(!JSON.stringify(result).includes(sdk.apiKey));
});

test('export and restore retain scoped history without exporting access credentials', database, async (t) => {
  const f = await incidentFixture(t),
    owner = await f.project(),
    other = await f.project();
  const { incidentId } = await (await f.request('/events', owner, 'POST', event)).json();
  await f.request('/events', other, 'POST', { message: 'not exported' });
  await f.request('/incidents/' + incidentId + '/resolve', owner, 'POST', { note: 'Verified fix' });
  const data = await (await f.request('/access/export', owner)).json();
  assert.equal(data.events.length, 1);
  assert.ok(!JSON.stringify(data).includes(hashKey(owner)));
  const g = await incidentFixture(t);
  const key = await restore(g.db, data);
  assert.equal((await g.detail(key, incidentId)).resolutionNote, 'Verified fix');
  await assert.rejects(restore(g.db, data));
  assert.equal((await g.request('/incidents', owner)).status, 401);
});

test(
  'Copilot scopes questions and validates citations before displaying a model answer',
  database,
  async (t) => {
    let requests = 0;
    const f = await incidentFixture(t, undefined, {
      limits: unlimited,
      llm: {
        async complete(prompt) {
          assert.doesNotMatch(prompt.user, /ic_[a-f0-9]{64}/);
          return JSON.stringify({ answer: 'Inspect the checkout input', citations: [requests++ ? 999 : 0] });
        },
      },
    });
    const owner = await f.project(),
      other = await f.project();
    const { incidentId } = await (await f.request('/events', owner, 'POST', event)).json();
    const ask = (key: string, useModel = true) =>
      f.request('/incidents/' + incidentId + '/ask', key, 'POST', { question: 'Why? ' + owner, useModel });
    assert.equal((await ask(other)).status, 404);
    assert.equal((await (await ask(owner, false)).json()).source, 'Recorded evidence');
    assert.equal(requests, 0);
    assert.equal((await (await ask(owner)).json()).source, 'Model review');
    assert.equal((await (await ask(owner)).json()).source, 'Recorded evidence');
    await f.db.query('UPDATE copilot_usage SET calls=20');
    assert.match((await (await ask(owner)).json()).answer, /limit reached/);
    assert.equal(requests, 2);
  },
);

test(
  'the stream refreshes only its project, and metrics and heartbeat alerts survive retries',
  database,
  async (t) => {
    const f = await incidentFixture(t),
      key = await f.project(),
      other = await f.project();
    const controller = new AbortController();
    try {
      const stream = await fetch(f.base + '/stream', {
        headers: { authorization: 'Bearer ' + key },
        signal: controller.signal,
      });
      const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
      assert.match((await reader.read()).value!, /ready/);
      await f.request('/events', key, 'POST', event);
      assert.match((await reader.read()).value!, /refresh/);
    } finally {
      controller.abort();
    }
    await f.request('/heartbeat', key, 'POST', event);
    await f.db.query("UPDATE service_pulses SET seen_at=now()-interval '5 minutes'");
    await checkPulses(f.db);
    await checkPulses(f.db);
    // Even across a minute boundary, one of two adjacent buckets reaches 20.
    for (let i = 0; i < 38; i++) await f.request('/events', key, 'POST', event);
    await f.request('/events', key, 'POST', { ...event, environment: 'production' });
    const list = await (await f.request('/incidents', key)).json();
    assert.equal(list.incidents.length, 2);
    assert.deepEqual(list.incidents[0].dependencies, ['billing']);
    const info = await (await f.request('/monitor', key)).json();
    assert.ok(info.services[0].offline);
    assert.equal(info.alerts.filter((a: { kind: string }) => a.kind === 'spike').length, 1);
    assert.equal(info.alerts.filter((a: { kind: string }) => a.kind === 'offline').length, 1);
    assert.equal((await (await f.request('/monitor', other)).json()).alerts.length, 0);
    const old = process.env.ALERT_PROJECT_ID;
    try {
      process.env.ALERT_PROJECT_ID = (
        await f.db.query('SELECT id FROM projects WHERE api_key_hash=$1', [hashKey(key)])
      ).rows[0].id;
      let delivered = 0;
      const send: typeof fetch = async (_, options) => {
        delivered++;
        assert.doesNotMatch(String(options?.body), /TimeoutError|ic_/);
        return new Response('ok');
      };
      await dispatchAlerts(f.db, 'https://example.invalid/hooks', send);
      assert.equal(delivered, 0);
      await dispatchAlerts(f.db, 'https://hooks.slack.com/services/fixture', send);
      assert.equal(delivered, 1);
    } finally {
      if (old) process.env.ALERT_PROJECT_ID = old;
      else delete process.env.ALERT_PROJECT_ID;
    }
  },
);

test(
  'only an owner can bind a verified public GitHub repo and the server sends no GitHub credentials',
  database,
  async (t) => {
    const f = await incidentFixture(t),
      owner = await f.project(null);
    const viewer = await (
      await f.request('/access/keys', owner, 'POST', { name: 'viewer', role: 'viewer', days: 1 })
    ).json();
    const original = globalThis.fetch;
    const tokens = ['GITHUB_TOKEN', 'GITHUB_ISSUES_TOKEN'];
    const old = tokens.map((k) => process.env[k]);
    let checks = 0;
    try {
      for (const name of tokens) delete process.env[name];
      t.mock.method(globalThis, 'fetch', async (input: string, options: RequestInit) => {
        if (input.startsWith(f.base)) return original(input, options);
        assert.equal(input, 'https://api.github.com/repos/example/storefront');
        assert.equal(options.redirect, 'error');
        assert.equal(new Headers(options.headers).has('Authorization'), false);
        if (++checks === 1) return new Response(null, { status: 403, headers: { 'x-ratelimit-remaining': '0' } });
        return Response.json({ private: checks === 2 });
      });
      const bind = (key: string) =>
        f.request('/access/repository', key, 'POST', { repository: 'example/storefront' });
      assert.equal((await bind(viewer.apiKey)).status, 403);
      assert.equal((await bind(owner)).status, 429);
      assert.equal((await bind(owner)).status, 404);
      assert.equal((await bind(owner)).status, 200);
      assert.equal((await bind(owner)).status, 409);
      assert.equal(
        (await (await f.request('/access', viewer.apiKey)).json()).repository,
        'example/storefront',
      );
      process.env.GITHUB_TOKEN = 'configured';
      assert.equal((await bind(owner)).status, 403);
      assert.equal(checks, 4);
    } finally {
      tokens.forEach((k, i) => {
        if (old[i] !== undefined) process.env[k] = old[i];
        else delete process.env[k];
      });
    }
  },
);

test('GitHub sessions require a verified provider and inherit expiry and revocation',database,async t=>{
  const f=await incidentFixture(t);
  const owner=await f.project();
  const grant=await (await f.request('/access/keys',owner,'POST',{name:'Dev',role:'viewer',days:1})).json();
  const saved=process.env.NETLIFY_IDENTITY_ORIGIN;
  process.env.NETLIFY_IDENTITY_ORIGIN='https://example.netlify.app';
  t.after(()=>{if(saved)process.env.NETLIFY_IDENTITY_ORIGIN=saved;else delete process.env.NETLIFY_IDENTITY_ORIGIN;});
  const original=globalThis.fetch;
  let provider='email';
  t.mock.method(globalThis,'fetch',async(url:string,options:RequestInit)=>{
    if(url.startsWith(f.base))return original(url,options);
    assert.equal(url,'https://example.netlify.app/.netlify/identity/user');
    assert.equal(new Headers(options.headers).get('authorization'),'Bearer example.identity.signature');
    assert.equal(options.redirect,'error');
    return Response.json({id:'b4d47201-c314-4d1e-bfaf-0feba086ebcc',app_metadata:{provider}});
  });
  const login=(key?:string)=>f.request('/auth/github','example.identity.signature','POST',{key});
  assert.equal((await login(owner)).status,403);
  provider='github';
  assert.equal((await login()).status,401);
  const bound=await login(grant.apiKey);
  assert.equal(bound.status,200);
  const first=(await bound.json()).apiKey;
  assert.equal((await f.request('/events',first,'POST',event)).status,403);
  const next=(await (await login()).json()).apiKey;
  assert.equal((await f.request('/access',first)).status,401);
  assert.equal((await (await f.request('/access',next)).json()).role,'viewer');
  await f.request('/auth/logout',next,'POST');
  assert.equal((await f.request('/access',next)).status,401);
  const third=(await (await login()).json()).apiKey;
  await f.db.query("UPDATE github_accounts SET expires_at=now()-interval '1 minute'");
  assert.equal((await f.request('/access',third)).status,401);
  const last=(await (await login()).json()).apiKey;
  await f.request('/access/keys/'+grant.id+'/revoke',owner,'POST');
  assert.equal((await f.request('/access',last)).status,401);
  assert.equal((await login()).status,401);
});

test('a model proposes code but only an authorized reviewer can approve the current revision', database, async t=>{
  let calls=0;
  const f=await incidentFixture(t,undefined,{limits:unlimited,llm:{async complete(){
    calls++;
    return JSON.stringify({replacement:"const name = user?.name ?? 'Guest';",reason:'Handle guests',test:'Try a missing user.'});
  }}});
  const owner=await f.project(),other=await f.project();
  const viewer=await (await f.request('/access/keys',owner,'POST',{name:'Read only',role:'viewer',days:1})).json();
  const {incidentId}=await (await f.request('/events',owner,'POST',event)).json();
  const route='/incidents/'+incidentId+'/fix';
  const suggest=(key:string,original='const name = user.name;')=>f.request(route,key,'POST',{original});
  assert.equal((await suggest(other)).status,404);
  assert.equal((await suggest(owner,owner)).status,400);
  assert.equal((await suggest(viewer.apiKey)).status,403);
  assert.equal(calls,0);
  const revision=await suggest(owner);
  assert.equal(revision.status,201);
  const first=await revision.json();
  assert.equal(first.status,'pending');
  assert.equal((await suggest(owner)).status,409);
  const review=(key:string,id:string,status='approved')=>f.request(route+'/review',key,'POST',{id,status});
  assert.equal((await review(viewer.apiKey,first.id)).status,403);
  assert.equal((await review(other,first.id)).status,409);
  assert.equal((await review(owner,first.id,'rejected')).status,200);
  const second=await (await suggest(owner)).json();
  assert.equal((await review(owner,first.id)).status,409);
  assert.equal((await review(owner,second.id)).status,200);
  assert.equal((await review(owner,second.id,'rejected')).status,409);
  const current=await f.detail(owner,incidentId);
  assert.equal(current.fixProposal.reviewedBy,'Owner');
  assert.equal(current.fixProposal.status,'approved');
  assert.equal(current.status,'open');
  assert.equal(calls,2);
});
