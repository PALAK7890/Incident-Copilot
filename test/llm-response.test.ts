import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLlmResponse, type LlmResult } from '../src/llm/response.js';

const first = '1234567' + 'a'.repeat(33);
const second = 'abcdef0' + 'b'.repeat(33);
const candidates = [{ sha: first, files: ['src/a.js'] }, { sha: second, files: ['src/b.js'] }];
const judgment = (commitSha = first, confidence = 0.7): LlmResult['suspects'][number] => ({
  commitSha, confidence, reasoning: 'Changed checkout', citations: [{ file: 'src/a.js', line: 5 }],
});
const reply = (...suspects: LlmResult['suspects']) => JSON.stringify({ summary: 'Checkout regression', suspects });
const valid = reply(judgment());
const expected = { ok: true, value: { summary: 'Checkout regression', rootCause: '', suspects: [judgment()] } };

test('47: parses plain structured json', () => assert.deepEqual(parseLlmResponse(valid, candidates), expected));
test('48: parses fenced json', () => {
  assert.deepEqual(parseLlmResponse('\x60\x60\x60json\n' + valid + '\n\x60\x60\x60', candidates), expected);
});
test('49: extracts a json object from surrounding prose', () => {
  assert.deepEqual(parseLlmResponse('Here is the answer: ' + valid + ' end of reply', candidates), expected);
});
test('50: reports a missing json object', () => {
  assert.deepEqual(parseLlmResponse('no braces', candidates), { ok: false, reason: 'no_json' });
});
test('51: rejects invalid json', () => {
  assert.deepEqual(parseLlmResponse('{x}', candidates), { ok: false, reason: 'invalid_json' });
});
test('52: rejects missing required fields', () => {
  assert.deepEqual(parseLlmResponse('{"suspects":[]}', candidates), { ok: false, reason: 'schema_mismatch' });
});
