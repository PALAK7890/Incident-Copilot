import assert from 'node:assert/strict';
import test from 'node:test';
import { pathMatches } from '../src/analysis/paths.js';

test('6: maps compiled files to source files', () => {
  assert.equal(pathMatches('dist/payment.js', 'src/payment.ts'), true);
  assert.equal(pathMatches('build/payment.cjs', 'payment.tsx'), true);
  assert.equal(pathMatches('out/payment.mjs', 'src/payment.jsx'), true);
});

test('7: accepts whole-path suffixes in monorepos', () => {
  assert.equal(pathMatches('src/payment.js', 'server/src/payment.ts'), true);
});

test('8: rejects partial filenames and partial segments', () => {
  assert.equal(pathMatches('src/payment.js', 'src/payments.ts'), false);
  assert.equal(pathMatches('src/payment.js', 'server/mysrc/payment.ts'), false);
});

test('9: rejects unrelated paths with the same basename', () => {
  assert.equal(pathMatches('src/payment.js', 'src/other/payment.ts'), false);
});

test('10: strips leading path markers and ignores declaration files', () => {
  assert.equal(pathMatches('./src/a.js', '/src/a.js'), true);
  assert.equal(pathMatches('src/a.js', 'src/a.d.ts'), false);
});
