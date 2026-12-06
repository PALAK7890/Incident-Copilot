import assert from 'node:assert/strict';
import { get } from 'node:http';
import test from 'node:test';
import { database, limited, trafficFixture } from './support/traffic-fixture.js';

test('L26 one trusted hop separates forwarded client addresses', database, async t => {
  const f = await trafficFixture(t, {trustProxy:1, ipPerMin:5});
  const hit = (ip: string) => fetch(f.base + '/incidents',
    {headers:{Authorization:'Bearer ' + f.key,'X-Forwarded-For':ip}});
  for (let i = 0; i < 5; i++) assert.equal((await hit('192.0.2.1')).status, 200);
  await limited(await hit('192.0.2.1'), 'ip', 12);
  assert.equal((await hit('192.0.2.2')).status, 200);
});
test('L27 direct connections ignore forwarded addresses', database, async t => {
  const f = await trafficFixture(t, {trustProxy:0, ipPerMin:1});
  const hit = (ip: string) => fetch(f.base + '/incidents',
    {headers:{Authorization:'Bearer ' + f.key,'X-Forwarded-For':ip}});
  assert.equal((await hit('192.0.2.1')).status, 200);
  await limited(await hit('192.0.2.2'), 'ip', 60);
});
test('L28 server buckets stay bounded under 20000 different client addresses', database, async t => {
  const f = await trafficFixture(t, {trustProxy:1, ipPerMin:1, authFailPerMin:2, maxKeys:100});
  const hit = (i: number) => new Promise<void>((resolve, reject) => {
    const headers = {'X-Forwarded-For':'198.18.' + (i >> 8) + '.' + (i & 255)};
    get(f.base + '/incidents', {headers}, res => {
      res.resume();
      res.on('end', () => res.statusCode === 401 ? resolve() : reject(new Error('Unexpected admission result')));
    }).on('error', reject);
  });
  for (let i = 0; i < 20000; i += 32) {
    await Promise.all(Array.from({length:32}, (_, j) => hit(i + j)));
    assert.ok(f.buckets.ipFlood.size <= 100); assert.ok(f.buckets.authFailures.size <= 100);
  }
  assert.equal(f.buckets.ipFlood.size, 100);
});
test('L29 rejection bodies logs and stored records exclude the project credential', database, async t => {
  const output: unknown[][] = [];
  for (const method of ['log','warn','error','info'] as const) t.mock.method(console, method, (...args: unknown[]) => {output.push(args);});
  const f = await trafficFixture(t, {trustProxy:1, ipPerMin:6, eventsPerMin:3, apiPerMin:1, eventsPerDay:1, authFailPerMin:1});
  const ip = '192.0.2.100';
  const request = (route: string, key: string, method: string) => fetch(f.base + route, {method,
    headers:{'X-Forwarded-For':ip, Authorization:'Bearer ' + key,'Content-Type':'application/json'},
    body:method === 'POST' ? JSON.stringify({message:'Error ' + f.key, stackTrace:'Error: ' + f.key}) : undefined});
  assert.equal((await request('/events', f.key, 'POST')).status, 201);
  await limited(await request('/events', f.key, 'POST'), 'daily');
  await request('/incidents', f.key, 'GET');
  await limited(await request('/incidents', f.key, 'GET'), 'project');
  assert.equal((await request('/incidents', 'invalid', 'GET')).status, 401);
  await limited(await request('/incidents', f.key, 'GET'), 'auth');
  await limited(await request('/incidents', f.key, 'GET'), 'ip');
  const tables = await f.db.query('SELECT tablename FROM pg_tables WHERE schemaname=current_schema()');
  for (const {tablename} of tables.rows) {
    assert.match(tablename, /^\w+$/);
    const {rows} = await f.db.query('SELECT * FROM "' + tablename + '"');
    assert.ok(!JSON.stringify(rows).includes(f.key), 'Credential persisted in ' + tablename);
  }
  assert.ok(!JSON.stringify(output).includes(f.key));
});
