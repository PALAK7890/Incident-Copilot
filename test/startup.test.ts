import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('development warns once when the selected provider has no key', {
  skip: !process.env.DATABASE_URL && 'PostgreSQL is required for server startup',
}, async () => {
  const server = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const child = spawn(process.execPath, [server], {
    env: {
      NODE_ENV: 'development', DATABASE_URL: process.env.DATABASE_URL, PORT: '0',
      ANALYSIS_POLL_MS: '0', LLM_PROVIDER: 'groq', LLM_API_KEY: 'unused-provider-sentinel',
    },
    timeout: 15000,
  });
  let stdout = '', stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdout.on('data', chunk => {
    stdout += chunk;
    if (stdout.includes('listening on port')) child.kill();
  });
  await once(child, 'close');
  assert.ok(stdout.includes('listening on port'));
  assert.equal(stderr.match(/model ranking is disabled/gi)?.length, 1);
  assert.ok(!(stdout + stderr).includes('unused-provider-sentinel'));
});
