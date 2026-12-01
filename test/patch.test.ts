import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePatchHunks } from '../src/analysis/patch.js';

test('1: converts the new hunk start and count to an inclusive range', () => {
  assert.deepEqual(parsePatchHunks('@@ -10,3 +12,5 @@'), [{ start: 12, end: 16 }]);
});

test('2: defaults an omitted count to one', () => {
  assert.deepEqual(parsePatchHunks('@@ -1 +1 @@'), [{ start: 1, end: 1 }]);
});

test('3: treats pure deletion as a point', () => {
  assert.deepEqual(parsePatchHunks('@@ -5,2 +4,0 @@'), [{ start: 4, end: 4 }]);
});

test('4: returns multiple hunks in patch order', () => {
  assert.deepEqual(parsePatchHunks('@@ -1 +1 @@ example\n+x\n@@ -7 +9,2 @@\n+y'), [
    { start: 1, end: 1 }, { start: 9, end: 10 },
  ]);
});

test('5: returns no ranges for missing or empty patches', () => {
  assert.deepEqual(parsePatchHunks(), []);
  assert.deepEqual(parsePatchHunks(''), []);
});
