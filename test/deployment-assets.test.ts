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

test('L37 deployment examples describe each traffic control and configure proxy trust', () => {
  const variables = {
    TRUST_PROXY: 0, RATE_LIMIT_IP_PER_MIN: 1200, AUTH_FAIL_PER_MIN: 20,
    API_PER_MIN_PER_PROJECT: 300, EVENTS_PER_MIN_PER_PROJECT: 600,
    EVENTS_PER_DAY_PER_PROJECT: 50000, EVENTS_RETAINED_PER_INCIDENT: 50, RATE_LIMIT_MAX_KEYS: 10000,
  };
  const table = read('README.md').split('### Runtime settings')[1]!.split('### Running the production stack')[0]!;
  const example = read('.env.example').split('\n');
  for (const [name, value] of Object.entries(variables)) {
    assert.ok(example.includes(name + '=' + value), name);
    const row = table.split('\n').find(line => line.startsWith('| `' + name + '` |'));
    assert.ok(row, name);
    const [, , , defaultValue, purpose] = row.split('|');
    assert.ok(defaultValue?.includes('`' + value + '`'), name);
    assert.ok(purpose?.trim(), name);
  }
  assert.match(read('docker-compose.prod.yml'), /TRUST_PROXY: \$\{TRUST_PROXY:-0\}/);
  assert.match(read('scripts/smoke-production.sh'), /^TRUST_PROXY=0$/m);
});
