import assert from 'node:assert/strict';
import test from 'node:test';
import { truncatePatch } from '../src/llm/patch.js';

test('39: keeps patches within the cap unchanged', () => {
  assert.equal(truncatePatch('abc', 3), 'abc');
  assert.equal(truncatePatch('abc', 4), 'abc');
  assert.equal(truncatePatch('', 0), '');
});

test('40: reports how many characters were omitted', () => {
  assert.equal(truncatePatch('x'.repeat(100), 40), 'x'.repeat(40) + '\n... [truncated 60 chars]');
});
