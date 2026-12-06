import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { createApp } from '../src/app.js';

const origin = 'http://localhost:5173';
async function start(t: TestContext, origins?: string) {
  const previous = process.env.CORS_ORIGINS;
  if (origins === undefined) delete process.env.CORS_ORIGINS;
  else process.env.CORS_ORIGINS = origins;
  const app = createApp({ query: async () => ({ rows: [] }) } as unknown as Pool);
  if (previous === undefined) delete process.env.CORS_ORIGINS;
  else process.env.CORS_ORIGINS = previous;
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return (from: string, method = 'GET', path = '/health') =>
    fetch('http://127.0.0.1:' + address.port + path, { method, headers: { Origin: from } });
}

function noCors(response: Response) {
  assert.ok(![...response.headers.keys()].some(header => header.startsWith('access-control-')));
}

test('W1 exact allowed origin is reflected with Vary', async t => {
  const request = await start(t, 'https://example.org, ' + origin);
  const response = await request(origin);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.match(response.headers.get('vary') ?? '', /\bOrigin\b/i);
});

test('W2 disallowed normal requests still reach the route', async t => {
  const request = await start(t, origin);
  const response = await request(origin + '.invalid');
  assert.deepEqual(await response.json(), { status: 'ok' });
  noCors(response);
});

test('W3 allowed preflight bypasses authentication on any path', async t => {
  const request = await start(t, origin);
  const response = await request(origin, 'OPTIONS', '/unregistered');
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-methods'), 'GET, POST, PUT, OPTIONS');
  assert.equal(response.headers.get('access-control-allow-headers'), 'Authorization, Content-Type');
  assert.equal(response.headers.get('access-control-max-age'), '600');
  assert.equal(response.headers.get('access-control-allow-credentials'), null);
});

test('W4 disallowed preflight returns an empty 204', async t => {
  const request = await start(t, origin);
  const response = await request('https://other.example', 'OPTIONS', '/incidents');
  assert.equal(response.status, 204);
  noCors(response);
});

test('W5 unset origins and wildcards grant no cross-origin access', async t => {
  const warning = t.mock.method(console, 'warn', () => {});
  for (const setting of [undefined, '', '*']) {
    const request = await start(t, setting);
    noCors(await request(origin));
    noCors(await request(origin, 'OPTIONS'));
  }
  assert.equal(warning.mock.callCount(), 1);
});
