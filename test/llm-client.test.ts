import assert from 'node:assert/strict';
import test from 'node:test';
import { createLlmClient } from '../src/llm/client.js';
import { LlmError } from '../src/llm/error.js';

const apiKey = 'test-key-must-not-escape';
const prompt = { system: 'System', user: 'User' };
const client = (fetch: typeof globalThis.fetch) =>
  createLlmClient({ apiKey, model: 'test-model', maxTokens: 42, timeoutMs: 500, fetch });

test('61: sends the expected messages api request', async () => {
  const llm = client(async (url, request) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    assert.equal(request?.method, 'POST');
    const headers = new Headers(request.headers);
    assert.equal(headers.get('x-api-key'), apiKey);
    assert.equal(headers.get('anthropic-version'), '2023-06-01');
    assert.equal(headers.get('content-type'), 'application/json');
    assert.ok(request.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(String(request.body)), {
      model: 'test-model', max_tokens: 42, system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
    });
    return Response.json({ content: [{ type: 'text', text: 'reply' }] });
  });
  assert.equal(await llm.complete(prompt), 'reply');
});

test('62: joins text blocks and ignores nontext blocks', async () => {
  const llm = client(async () => Response.json({ content: [
    { type: 'text', text: 'one' }, { type: 'tool_use', text: { ignored: true } }, { type: 'text', text: 'two' },
  ] }));
  assert.equal(await llm.complete(prompt), 'one\ntwo');
});

async function assertStatus(status: number, code: string) {
  const llm = client(async () => new Response(apiKey, { status }));
  await assert.rejects(llm.complete(prompt), (error) =>
    error instanceof LlmError && error.code === code && error.message === code);
}

test('63: classifies auth rate-limit and bad request errors', async () => {
  await assertStatus(401, 'unauthorized');
  await assertStatus(429, 'rate_limited');
  await assertStatus(400, 'bad_request');
});
test('64: classifies server errors as unavailable', async () => {
  await assertStatus(500, 'unavailable');
  await assertStatus(529, 'unavailable');
});
test('65: treats timeouts and aborts as timeouts', async () => {
  for (const name of ['TimeoutError', 'AbortError']) {
    const llm = client(async () => { throw new DOMException(apiKey, name); });
    await assert.rejects(llm.complete(prompt), { name: 'LlmError', message: 'timeout', code: 'timeout' });
  }
});
test('66: rejects responses without text', async () => {
  const llm = client(async () => Response.json({ content: [{ type: 'tool_use' }, { type: 'text', text: ' ' }] }));
  await assert.rejects(llm.complete(prompt), { code: 'empty_response' });
});
test('67: keeps the key out of errors for malformed bodies or transport failures', async () => {
  await assertStatus(418, 'http_error');
  const invalid = client(async () => new Response(apiKey));
  await assert.rejects(invalid.complete(prompt), { message: 'http_error' });
  const broken = client(async () => { throw new TypeError(apiKey); });
  await assert.rejects(broken.complete(prompt), { message: 'http_error' });
  const echoed = client(async () => Response.json({ content: [{ type: 'text', text: 'echo ' + apiKey }] }));
  assert.equal(await echoed.complete(prompt), 'echo [REDACTED]');
});
