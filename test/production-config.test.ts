import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { validateProductionConfig } from '../src/config/production.js';

const env = {
  NODE_ENV: 'production', TRUST_PROXY: '0', DATABASE_URL: 'postgresql://localhost/incident', PORT: '8080',
  CORS_ORIGINS: 'https://a.com,http://localhost:5173', ANALYSIS_DAILY_LLM_LIMIT: '100',
  GITHUB_ISSUES_TOKEN: 'example', GITHUB_TOKEN: 'placeholder-a', LLM_API_KEY: 'placeholder-b',
};

function check(overrides: NodeJS.ProcessEnv = {}) {
  const warnings: string[] = [];
  return { ...validateProductionConfig({ ...env, ...overrides }, message => warnings.push(message)), warnings };
}

test('D1 valid production settings start without configuration warnings', () => {
  assert.deepEqual(check(), { ok: true, errors: [], warnings: [] });
  assert.equal(check({ DATABASE_URL: 'postgres://localhost/incident', PORT: undefined }).ok, true);
});
test('D2 production requires a postgres connection string', () => {
  for (const value of [undefined, '', 'mysql://localhost/incident'])
    assert.deepEqual(check({ DATABASE_URL: value }).errors, ['DATABASE_URL']);
});
test('D3 port must be an integer in the TCP port range', () => {
  for (const value of ['abc', '0', '70000', '1.5', ''])
    assert.deepEqual(check({ PORT: value }).errors, ['PORT']);
  for (const value of ['1', '8080', '65535']) assert.ok(check({ PORT: value }).ok);
});
test('D4 every CORS entry must be an exact HTTP origin', () => {
  for (const value of [undefined, '', '*', 'https://*.example', 'https://a.com/path', 'https://a.com/',
    'ftp://a.com', 'https://a.com?x', 'https://a.com,http://b.com/', 'https://a.com,'])
    assert.deepEqual(check({ CORS_ORIGINS: value }).errors, ['CORS_ORIGINS']);
  assert.ok(check({ CORS_ORIGINS: 'https://a.com,http://localhost:5173' }).ok);
});
test('D5 each missing optional integration warns once and ingestion remains enabled', () => {
  const result = check({ LLM_API_KEY: undefined, GITHUB_TOKEN: ' ' });
  assert.ok(result.ok);
  assert.equal(result.warnings.length, 2);
  assert.ok(result.warnings.some(message => /LLM_API_KEY.*skipped/.test(message)));
  assert.ok(result.warnings.some(message => /GITHUB_TOKEN.*skipped/.test(message)));
});
test('D6 the daily limit accepts non-negative whole numbers', () => {
  for (const value of ['-1', 'x', '2.2', ''])
    assert.deepEqual(check({ ANALYSIS_DAILY_LLM_LIMIT: value }).errors, ['ANALYSIS_DAILY_LLM_LIMIT']);
  for (const value of [undefined, '0', '250']) assert.ok(check({ ANALYSIS_DAILY_LLM_LIMIT: value }).ok);
});
test('D7 diagnostics never echo supplied values', () => {
  const fields = ['DATABASE_URL', 'PORT', 'CORS_ORIGINS', 'ANALYSIS_DAILY_LLM_LIMIT'];
  const values = fields.map((_, i) => 'private-sentinel-' + i);
  const result = check({ ...Object.fromEntries(fields.map((field, i) => [field, values[i]])),
    LLM_API_KEY: '', GITHUB_TOKEN: '' });
  assert.deepEqual(result.errors, fields);
  for (const value of values) assert.ok(![...result.warnings, ...result.errors].join(' ').includes(value));
});
test('D8 non-production keeps its existing startup behavior', () => {
  assert.deepEqual(check({ NODE_ENV: 'test', PORT: 'invalid', DATABASE_URL: '', CORS_ORIGINS: '', GITHUB_TOKEN: '' }),
    { ok: true, errors: [], warnings: [] });
});
test('D9 invalid production settings exit one before connecting or listening', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], {
    env: { NODE_ENV: 'production', PORT: 'private-invalid-port' }, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 1);
  for (const variable of ['PORT', 'DATABASE_URL', 'CORS_ORIGINS']) assert.ok(result.stderr.includes(variable));
  assert.doesNotMatch(result.stdout + result.stderr, /listening|private-invalid-port|ECONNREFUSED/);
});

test('production startup does not print a malformed connection string from the database driver', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], {
    env: { ...env, DATABASE_URL: 'postgres://private-sentinel@[invalid' }, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DATABASE_URL/);
  assert.doesNotMatch(result.stdout + result.stderr, /private-sentinel/);
});
