import assert from 'node:assert/strict';
import test from 'node:test';
import { fingerprint, parseStack } from '../src/fingerprint.js';

test('parses named and anonymous Node frames, omitting internals', () => {
  assert.deepEqual(parseStack([
    'TypeError: checkout failed',
    '    at async checkout (file:///srv/release/src/payment.js:42:7)',
    '    at C:\\release\\src\\app.js:2:3',
    '    at run (node:internal/main:1:1)',
    '    at run (/srv/node_modules/lib/index.js:1:1)',
  ].join('\n')), [
    { file: 'src/payment.js', functionName: 'async checkout', line: 42, column: 7 },
    { file: 'src/app.js', functionName: '', line: 2, column: 3 },
  ]);
});

test('groups recurring errors across line shifts and release directories', () => {
  assert.equal(
    fingerprint('Order 12 failed', 'Error: Order 12 failed\n at pay (/r1/src/pay.js:3:3)'),
    fingerprint('Order 99 failed', 'Error: Order 99 failed\n at pay (/r2/src/pay.js:4:8)'),
  );
});

test('separates unrelated errors and supports missing frames', () => {
  assert.notEqual(fingerprint('Broken', ' at pay (src/a.js:1:1)'), fingerprint('Broken', ' at pay (src/b.js:1:1)'));
  assert.notEqual(fingerprint('Broken', ''), fingerprint('Timed out', ''));
});
