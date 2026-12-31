import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { analysisConfig } from '../src/analysis/config.js';
import { validateProductionConfig } from '../src/config/production.js';
import { createLlmClient } from '../src/llm/client.js';
import { runCli } from '../src/eval/cli.js';
import { modeClient, ReplayMissError } from '../src/eval/llm-modes.js';
import { promptKey } from '../src/ranking/review.js';

const prompt = { system: 'Return JSON', user: 'Review the change' };
const options = { provider: 'groq' as const, model: 'test-model', apiKey: 'test-only', timeoutMs: 500, maxTokens: 42 };
const success = (content: string) => Response.json({ choices: [{ message: { content } }],
  usage: { prompt_tokens: 13, completion_tokens: 5 } });

test('Groq sends chat roles, bearer auth and JSON mode and reads token usage', async () => {
  const client = createLlmClient({ ...options, fetch: async (url, req) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    const headers = new Headers(req?.headers);
    assert.equal(headers.get('user-agent'), 'Incident-Copilot/0.1');
    assert.equal(headers.get('authorization'), 'Bearer ' + options.apiKey);
    assert.equal(headers.get('x-api-key'), null);
    assert.equal(headers.get('anthropic-version'), null);
    assert.equal(req?.redirect, 'error');
    assert.deepEqual(JSON.parse(String(req?.body)), { model: 'test-model', max_completion_tokens: 42,
      response_format: { type: 'json_object' }, messages: [
        { role: 'system', content: prompt.system }, { role: 'user', content: prompt.user },
      ] });
    return success('returned ' + options.apiKey);
  } });
  const usages: {inputTokens: number; outputTokens: number}[] = [];
  const reply = await client.complete(prompt, usage => usages.push(usage));
  assert.deepEqual(usages, [{ inputTokens: 13, outputTokens: 5 }]);
  assert.equal(reply, 'returned [REDACTED]');
});

test('production diagnostics distinguish network and HTTP failures without logging sensitive text', async t => {
  const previous = { NODE_ENV: process.env.NODE_ENV, LOG_LEVEL: process.env.LOG_LEVEL };
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.NODE_ENV = 'production';
  process.env.LOG_LEVEL = 'info';
  const warn = t.mock.method(console, 'warn', () => {});
  const denied = createLlmClient({ ...options, fetch: async () => Response.json({ error: options.apiKey }, { status: 403 }) });
  const offline = createLlmClient({ ...options, fetch: async () => { throw new TypeError(options.apiKey); } });
  await assert.rejects(denied.complete(prompt));
  await assert.rejects(offline.complete(prompt));
  process.env.LOG_LEVEL = 'silent';
  await assert.rejects(denied.complete(prompt));
  assert.deepEqual(warn.mock.calls.map(c => JSON.parse(c.arguments[0])), [
    { level:'warn', msg:'model_request_failed', provider:'groq', status:403, json:true, code:'http_error' },
    { level:'warn', msg:'model_request_failed', provider:'groq', status:null, json:false, code:'transport' },
  ]);
});

test('Groq errors and empty replies use safe error codes', async () => {
  for (const [response, code] of [
    [new Response(options.apiKey, {status: 401}), 'unauthorized'],
    [new Response(options.apiKey, {status: 429}), 'rate_limited'],
    [Response.json({ choices: [] }), 'empty_response'],
    [Response.json({ choices: [{ message: {content: null} }] }), 'empty_response'],
    [Response.json({ detail: options.apiKey }), 'http_error'],
  ] as const) {
    const llm = createLlmClient({ ...options, fetch: async () => response });
    await assert.rejects(llm.complete(prompt), { code, message: code });
  }
});

test('provider selection rejects unknown names and does not reuse another provider key', async () => {
  const env = { NODE_ENV: 'production', TRUST_PROXY: '0', DATABASE_URL: 'postgres://localhost/db', CORS_ORIGINS: 'https://example.org',
    GITHUB_ISSUES_TOKEN: 'example', GITHUB_TOKEN: 'example', LLM_PROVIDER: 'groq', LLM_API_KEY: 'anthropic-example' };
  const warnings: string[] = [];
  assert.ok(validateProductionConfig(env, s => warnings.push(s)).ok);
  assert.deepEqual(warnings, ['GROQ_API_KEY is unset. Model ranking will be skipped.']);
  assert.deepEqual(validateProductionConfig({ ...env, LLM_PROVIDER: 'other' }).errors, ['LLM_PROVIDER']);
  assert.deepEqual(validateProductionConfig({ ...env, GROQ_API_KEY: 'sk-ant-placeholder' }).errors, ['GROQ_API_KEY']);
  assert.throws(() => analysisConfig({ LLM_PROVIDER: 'other' }), /LLM_PROVIDER/);
  assert.equal(analysisConfig(env).llm.model, 'llama-3.3-70b-versatile');
  assert.equal(analysisConfig({ ...env, LLM_MODEL: 'chosen' }).llm.model, 'chosen');
  assert.throws(() => createLlmClient({ ...options, apiKey: 'sk-ant-placeholder' }), /LLM_PROVIDER/);
  assert.throws(() => createLlmClient({ ...options, provider: 'anthropic', apiKey: 'gsk_placeholder' }), /LLM_PROVIDER/);
  const errors: string[] = [];
  const code = await runCli(['--mode=live'], env, {log: () => {}, error: m => errors.push(m)},
    async () => assert.fail('unexpected network request'));
  assert.equal(code, 2);
  assert.match(errors.join(' '), /GROQ_API_KEY/);
});

test('Groq recordings replay offline and are isolated by provider and model', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'incident-groq-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const record = modeClient('record', dir, { ...options, fetch: async () => success('{"summary":"example"}') })!;
  const original = await record.complete(prompt);
  assert.deepEqual(await readdir(dir), [promptKey(prompt, 'groq', options.model) + '.json']);
  const offline = { ...options, apiKey: '', fetch: async () => assert.fail('unexpected network request') };
  assert.equal(await modeClient('replay', dir, offline)!.complete(prompt), original);
  for (const mismatched of [{ ...offline, provider: 'anthropic' as const }, { ...offline, model: 'another' }])
    await assert.rejects(modeClient('replay', dir, mismatched)!.complete(prompt), ReplayMissError);
});
