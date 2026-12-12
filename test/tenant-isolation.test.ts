import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { seedDemo } from '../src/demo/seed.js';
import { embedIncident } from '../src/memory/worker.js';
import { localEmbedder } from '../src/memory/embeddingClient.js';
import { database, pmFixture, prose } from './support/postmortem-fixture.js';

async function denied(response: Response) {
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), {error: 'Incident not found'});
}

test('incident and event access stays with the owner even for identical stacks', database, async t => {
  const f = await pmFixture(t), other = await f.project();
  const input = {title: 'Checkout failed', resolved: false};
  const id = await f.incident(input);
  const before = await f.detail(f.key, id);
  assert.ok(before.latestEvent);
  const own = await f.incident({...input, owner: other});
  assert.notEqual(own, id);
  const list = await f.request('/incidents', other);
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).incidents.map((row: {id: string}) => row.id), [own]);
  await denied(await f.request('/incidents/' + id, other));
  await denied(await f.request('/incidents/' + id + '/resolve', other, 'POST', {note: 'Foreign edit'}));
  assert.deepEqual(await f.detail(f.key, id), before);
});

async function seeded(t: TestContext) {
  const f = await pmFixture(t);
  const {apiKey} = await seedDemo(f.db, {name: 'Private demo'});
  assert.ok(apiKey);
  const response = await f.request('/incidents?status=open', apiKey);
  const id: string = (await response.json()).incidents[0].id;
  const before = await f.detail(apiKey, id);
  assert.equal(before.analysisStatus, 'done');
  assert.ok(before.suspects.length);
  return {f, apiKey, id, before};
}

test('analysis cannot be requeued by another project', database, async t => {
  const {f, apiKey, id, before} = await seeded(t);
  await denied(await f.request('/incidents/' + id + '/analyze', f.key, 'POST'));
  assert.deepEqual(await f.detail(apiKey, id), before);
  assert.equal((await f.request('/incidents/' + id + '/analyze', apiKey, 'POST')).status, 202);
});

test('ranked suspects and evidence are private to the incident project', database, async t => {
  const {f, apiKey, id, before} = await seeded(t);
  assert.ok(before.suspects[0].evidence.length);
  await denied(await f.request('/incidents/' + id, f.key));
  await denied(await f.request('/incidents/' + id + '/analyze', f.key, 'POST'));
  assert.deepEqual((await f.detail(apiKey, id)).suspects, before.suspects);
});

test('embedding and recurrence searches exclude identical incidents in other projects', database, async t => {
  const f = await pmFixture(t), other = await f.project();
  const title = 'Duplicate payment';
  const id = await f.incident({title}), own = await f.incident({title, owner: other, resolved: false});
  for (const incident of [id, own]) await embedIncident(incident, {db: f.db, embedder: localEmbedder});
  const before = await f.detail(f.key, id);
  assert.equal(before.embeddingStatus, 'done');
  await denied(await f.request('/incidents/' + id, other));
  await denied(await f.request('/incidents/' + id + '/analyze', other, 'POST'));
  const current = await f.detail(other, own);
  assert.equal(current.embeddingStatus, 'done');
  assert.deepEqual(current.similar, []);
  assert.equal(current.regressionOf, null);
  assert.deepEqual(await f.detail(f.key, id), before);
});

test('postmortem reads, exports, edits and regeneration reject foreign IDs', database, async t => {
  const f = await pmFixture(t), other = await f.project();
  const id = await f.incident(), draft = await f.ready(id);
  assert.equal((await f.pm(id, 'GET', undefined, f.key, '.md')).status, 200);
  await denied(await f.pm(id, 'GET', undefined, other));
  await denied(await f.pm(id, 'GET', undefined, other, '.md'));
  await denied(await f.pm(id, 'PUT', {content: {...prose, summary: 'Foreign edit'}, expectedVersion: draft.version}, other));
  await denied(await f.pm(id, 'POST', {overwrite: true}, other));
  assert.deepEqual(await f.draft(id), draft);
});

test('a foreign issue request never reaches the issue writer', database, async t => {
  let calls = 0;
  const f = await pmFixture(t, {createIssue: async () => { calls++; throw new Error('Unexpected issue'); }});
  const other = await f.project(), id = await f.incident(), draft = await f.ready(id);
  await denied(await f.pm(id, 'POST', {confirm: true}, other, '/issues'));
  assert.equal(calls, 0);
  assert.deepEqual(await f.draft(id), draft);
});
