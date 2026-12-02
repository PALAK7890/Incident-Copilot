import assert from 'node:assert/strict';
import test from 'node:test';
import { truncatePatch, visibleNewLines } from '../src/llm/patch.js';

test('39: keeps patches within the cap unchanged', () => {
  assert.equal(truncatePatch('abc', 3), 'abc');
  assert.equal(truncatePatch('abc', 4), 'abc');
  assert.equal(truncatePatch('', 0), '');
});

test('40: reports how many characters were omitted', () => {
  assert.equal(truncatePatch('x'.repeat(100), 40), 'x'.repeat(40) + '\n... [truncated 60 chars]');
});

test('citation lines follow the new side of shown hunks, including context and excluding partial lines', () => {
  const patch = '@@ -2,3 +3,2 @@\n-gone\n keep\n-old\n+new\n@@ -11 +10,2 @@\n+shown\n+trimmed';
  assert.deepEqual([...visibleNewLines(patch, patch.length)], [3, 4, 10, 11]);
  assert.deepEqual([...visibleNewLines(patch, patch.length - 3)], [3, 4, 10]);
  assert.deepEqual([...visibleNewLines('@@ -1 +0,0 @@\n-old', 100)], []);
});
