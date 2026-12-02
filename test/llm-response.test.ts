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

test('53: drops unknown shas while keeping valid suspects', () => {
  assert.deepEqual(parseLlmResponse(reply(judgment('unknown'), judgment()), candidates), expected);
});
test('54: rejects a reply with no known suspects', () => {
  assert.deepEqual(parseLlmResponse(reply(judgment('unknown')), candidates), { ok: false, reason: 'no_valid_suspects' });
});
test('55: resolves a unique short sha and drops ambiguous prefixes', () => {
  assert.deepEqual(parseLlmResponse(reply(judgment(first.slice(0, 7))), candidates), expected);
  const ambiguous = [...candidates, { sha: '1234567' + 'c'.repeat(33), files: [] }];
  assert.deepEqual(parseLlmResponse(reply(judgment('1234567'), judgment()), ambiguous), expected);
});
test('56: clamps confidence to the valid range', () => {
  const parsed = parseLlmResponse(reply(judgment(first, 1.7), judgment(second, -0.2)), candidates);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.suspects.map(({ confidence }) => confidence), [1, 0]);
});
test('57: keeps only citations to supplied files and allows a missing line', () => {
  const entry = { ...judgment(), citations: [{ file: 'src/b.js', line: 9 }, { file: 'src/a.js' }] };
  const parsed = parseLlmResponse(reply(entry), candidates);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.suspects[0]?.citations, [{ file: 'src/a.js' }]);
});
test('58: keeps the first judgment for each resolved sha', () => {
  assert.deepEqual(parseLlmResponse(reply(judgment(), judgment('1234567', 1)), candidates), expected);
});
