import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name: string) => readFileSync(name, 'utf8');
test('H31 ci checks generated documentation and boots a seeded production stack', () => {
  const ci = read('.github/workflows/ci.yml'), smoke = read('scripts/smoke-production.sh');
  assert.match(ci,/run: npm run docs:check/);
  assert.match(ci,/run: scripts\/smoke-production.sh/);
  for (const fragment of ['trap cleanup EXIT','down -v','LOG_LEVEL=silent','dist/scripts/seed-demo.js',
    '--allow-production', "Authorization:'Bearer ' + apiKey", 'assert.equal(incidents.length, 14)'])
    assert.ok(smoke.includes(fragment),fragment);
  assert.ok(smoke.indexOf('up -d --no-build --wait') < smoke.indexOf('dist/scripts/seed-demo.js'));
});
test('H32 ci runs the full backend and web regression suites', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci,/run: npm run test:compiled/);
  assert.match(ci,/working-directory: web/);
  assert.match(ci,/run: npm test\s/);
});
