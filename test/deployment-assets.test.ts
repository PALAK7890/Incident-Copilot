import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const read = (name: string) => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');

test('D17 production image configuration excludes credentials and runs with health checks as node', () => {
  const runtime = read('Dockerfile').split(/^FROM /m).at(-1) ?? '';
  for (const directive of [/^USER node$/m, /^ENV NODE_ENV=production/m, /^HEALTHCHECK /m, /\/health/])
    assert.match(runtime, directive);
  const ignore = read('.dockerignore').split('\n');
  for (const pattern of ['.env*', '.git', 'node_modules', 'web/node_modules', 'eval/recordings', 'test'])
    assert.ok(ignore.includes(pattern));
});

test('D20 Netlify ships a SPA fallback and restricts script and style execution', () => {
  const headers = read('web/public/_headers');
  assert.match(headers, /X-Content-Type-Options: nosniff/i);
  assert.match(headers, /Referrer-Policy: no-referrer/i);
  assert.match(headers, /Content-Security-Policy:/i);
  assert.match(headers, /script-src 'self';/);
  assert.match(headers, /style-src 'self';/);
  assert.match(headers, /connect-src 'self' https: http:;/);
  assert.doesNotMatch(headers, /unsafe-eval|unsafe-inline/i);
  assert.match(read('web/public/_redirects'), /^\/\*\s+\/index\.html\s+200\s*$/);
});
