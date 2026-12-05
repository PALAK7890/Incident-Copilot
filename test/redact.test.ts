import assert from 'node:assert/strict';
import test from 'node:test';
import { redactSecrets } from '../src/redact.js';

const examples = [
  [33, 'auth ghp_' + 'a'.repeat(36), 'auth [REDACTED]'],
  [34, 'Authorization: Bearer abc.def-123', 'Authorization: Bearer [REDACTED]'],
  [35, 'AKIAIOSFODNN7EXAMPLE', '[REDACTED]'],
  [36, 'sk-' + 'a'.repeat(24), '[REDACTED]'],
] as const;

for (const [id, input, expected] of examples) {
  test(id + ': redacts credential format', () => assert.equal(redactSecrets(input), expected));
}

test('37: redacts quoted and unquoted credential assignments', () => {
  assert.equal(redactSecrets('password = "hunter2"'), 'password = [REDACTED]');
  assert.equal(redactSecrets('api_key: abc123'), 'api_key: [REDACTED]');
});

test('38: keeps ordinary exceptions unchanged', () => {
  for (const message of ["Cannot read properties of undefined (reading 'id')", 'Unexpected token < in JSON']) {
    assert.equal(redactSecrets(message), message);
  }
});

test('redacts bare project credentials in free text', () => {
  const key = 'ic_' + 'a1'.repeat(32);
  assert.equal(redactSecrets('received ' + key + ' from checkout'), 'received [REDACTED] from checkout');
});

test('redacts Groq keys in incident text and repository patches', () => {
  const key = 'gsk_' + 'a'.repeat(32);
  assert.equal(redactSecrets('+GROQ_API_KEY=' + key), '+GROQ_API_KEY=[REDACTED]');
  assert.equal(redactSecrets('failed with ' + key), 'failed with [REDACTED]');
});
