import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { close, getStats } from 'incident-copilot-sdk';
import { parseStack } from '../../dist/src/fingerprint.js';
import { pathMatches } from '../../dist/src/analysis/paths.js';
import { createApp } from '../src/app.js';
import { listen } from './support/listen.js';

let capture;
function demoModes() {
  const script = fileURLToPath(new URL('./support/capture-modes.js', import.meta.url));
  capture ??= promisify(execFile)(process.execPath, [script], { timeout: 15000 }).then(({ stdout }) => JSON.parse(stdout));
  return capture;
}

const expected = [
  ['null-deref', 'TypeError', 'orders.js', 'getOrder'],
  ['bad-json', 'SyntaxError', 'config.js', 'readPaymentConfig'],
  ['not-a-function', 'TypeError', 'payments.js', 'authorizePayment'],
  ['async-reject', 'Error', 'refunds.js', 'submitRefund'],
];

test('J17 healthy orders and health checks report zero errors', async t => {
  let calls = 0;
  const app = createApp({ bug: '', sdkConfig: {
    apiKey: randomUUID(), endpoint: 'https://example.invalid', process: new EventEmitter(),
    fetch: async () => { calls++; return { ok: true }; },
  } });
  t.after(close);
  const { base, stop } = await listen(app);
  t.after(stop);
  const health = await fetch(base + '/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'ok');
  const order = await fetch(base + '/orders/1');
  assert.equal(order.status, 200);
  assert.deepEqual(await order.json(), { id: '1', amount: 4200, currency: 'USD', customerName: 'Guest' });
  const member = await fetch(base + '/orders/2');
  assert.equal(member.status, 200);
  const registered = await member.json();
  assert.equal(registered.customerName, 'Demo customer');
  assert.deepEqual(registered.customer, { name: 'Demo customer' });
  assert.equal(calls, 0);
  assert.equal(getStats().sent, 0);
});

test('J18 each seeded failure reports once from its intended function', async () => {
  const captured = await demoModes();
  for (const [bug, type, file, fn] of expected) {
    const { events, status } = captured[bug];
    assert.equal(status, bug === 'async-reject' ? 202 : 500);
    assert.equal(events.length, 1, bug);
    assert.ok(events[0].message.startsWith(type + ':'));
    const [top] = parseStack(events[0].stackTrace);
    assert.equal(top.functionName, fn);
    assert.equal(top.file, 'src/' + file);
  }
});

test('J19 production application frames match the changed demo files', async () => {
  const captured = await demoModes();
  for (const [bug, , file] of expected) {
    const frames = parseStack(captured[bug].events[0].stackTrace);
    assert.equal(frames[0].file, 'src/' + file);
    assert.equal(pathMatches(frames[0].file, 'demo/src/' + file), true);
    assert.ok(frames.every(frame => !frame.file.includes('node_modules/')));
  }
});
