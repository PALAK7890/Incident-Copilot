import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { captureException, close, expressErrorHandler, flush, getStats, init } from 'incident-copilot-sdk';

function setup(t, overrides = {}) {
  const calls = [];
  const exits = [];
  const config = {
    apiKey: randomUUID(),
    endpoint: 'https://example.invalid/api/',
    process: new EventEmitter(),
    exit: code => exits.push(code),
    fetch: async (url, request) => {
      calls.push({ url, request, event: JSON.parse(request.body) });
      return { ok: true };
    },
    ...overrides,
  };
  init(config);
  t.after(close);
  return { config, calls, exits };
}

test('J1 init requires credentials and a destination', t => {
  assert.throws(() => init(), /apiKey/);
  assert.throws(() => init({ apiKey: randomUUID() }), /endpoint/);
  assert.throws(() => init({ endpoint: 'https://example.invalid' }), /apiKey/);
  assert.doesNotThrow(() => setup(t));
});

test('J2 posts the exact event contract with optional metadata', async t => {
  const { config, calls } = setup(t, { release: 'sha', environment: 'test' });
  const error = new Error('x');
  await captureException(error, { release: 'tag' });
  assert.equal(calls.length, 1);
  const [{ url, request, event }] = calls;
  assert.equal(url, 'https://example.invalid/api/events');
  assert.equal(request.method, 'POST');
  const headers = new Headers(request.headers);
  assert.equal(headers.get('authorization'), 'Bearer ' + config.apiKey);
  assert.equal(headers.get('content-type'), 'application/json');
  assert.deepEqual(event, { message: 'Error: x', stackTrace: error.stack, release: 'tag', environment: 'test' });
  assert.equal(getStats().sent, 1);
});

test('J3 normalizes non-errors and circular values without rejecting', async t => {
  const { calls } = setup(t, { dedupeWindowMs: 0 });
  const circular = {};
  circular.self = circular;
  for (const value of ['boom', { a: 1 }, circular, null, undefined]) await captureException(value);
  assert.deepEqual(calls.map(c => c.event.stackTrace), [
    'Error: boom', 'Error: Non-error thrown: {"a":1}', 'Error: Non-error thrown: {"self":"[Circular]"}',
    'Error: Unknown error', 'Error: Unknown error',
  ]);
  const hostile = new Error('inaccessible stack');
  Object.defineProperty(hostile, 'stack', { get() { throw Error(); } });
  await assert.doesNotReject(captureException(hostile));
});

test('J4 obeys all server field length limits', async t => {
  const { calls } = setup(t, { release: 'r'.repeat(101), environment: 'e'.repeat(51) });
  await captureException(new Error('x'.repeat(40000)));
  const [{ event }] = calls;
  assert.equal(event.stackTrace.length, 32768);
  assert.equal(event.message.length, 4096);
  assert.equal(event.release.length, 100);
  assert.equal(event.environment.length, 50);
});

test('J5 network errors and non-success responses increment failed', async t => {
  let calls = 0;
  setup(t, { fetch: async () => {
    if (++calls === 1) throw new Error('offline');
    return new Response(null, { status: 500 });
  } });
  await assert.doesNotReject(captureException('first'));
  await assert.doesNotReject(captureException('second'));
  assert.equal(getStats().failed, 2);
  assert.equal(getStats().sent, 0);
});

test('J6 bounds sends even when fetch ignores the aborted signal', async t => {
  let signal;
  setup(t, { timeoutMs: 50, fetch: (_url, request) => {
    signal = request.signal;
    return new Promise(() => {});
  } });
  await captureException('timeout');
  assert.equal(signal.aborted, true);
  assert.equal(getStats().failed, 1);
});

test('J7 deduplicates on five lines and expires accepted signatures', async t => {
  const { calls } = setup(t, { dedupeWindowMs: 100 });
  const error = new Error('same');
  error.stack = 'Error: same\n at a\n at b\n at c\n at d\n at firstTail';
  await captureException(error);
  error.stack = error.stack.replace('firstTail', 'secondTail');
  await captureException(error);
  assert.equal(calls.length, 1);
  await captureException('different');
  assert.equal(calls.length, 2);
  await delay(110);
  await captureException(error);
  assert.equal(calls.length, 3);
  assert.equal(getStats().droppedDedupe, 1);
});

test('J8 limits distinct sends in the rolling minute', async t => {
  const { calls } = setup(t, { maxEventsPerMinute: 3 });
  for (let n = 0; n < 5; n++) await captureException(String(n));
  assert.equal(calls.length, 3);
  assert.equal(getStats().droppedRateLimit, 2);
});

test('J9 caps pending sends and close releases hung captures', async t => {
  let starts = 0;
  setup(t, { maxQueue: 2, fetch: () => { starts++; return new Promise(() => {}); } });
  const pending = [captureException('one'), captureException('two')];
  await captureException('three');
  assert.equal(starts, 2);
  assert.equal(getStats().droppedQueue, 1);
  close();
  await Promise.all(pending);
  assert.equal(getStats().failed, 2);
});

test('J10 removes credentials from event text and metadata before transport', async t => {
  const { calls, config } = setup(t);
  const token = 'ghp_' + 'a'.repeat(36);
  const groq = 'gsk_' + 'a'.repeat(32);
  const message = ['Bearer abc.def-1', token, 'password="private"', config.apiKey, groq].join(' ');
  await captureException(new Error(message), { release: token, environment: config.apiKey });
  const [{ request, event }] = calls;
  for (const secret of ['abc.def-1', token, 'private', config.apiKey, groq]) assert.ok(!request.body.includes(secret));
  assert.match(event.stackTrace, /Bearer \[REDACTED\] \[REDACTED\] password=\[REDACTED\]/);
});

test('J11 uncaught errors flush once before exiting even after reinitialization', async t => {
  let finishSend;
  let finishExit;
  const exited = new Promise(resolve => { finishExit = resolve; });
  const { config } = setup(t, { exit: finishExit, fetch: () => new Promise(resolve => { finishSend = resolve; }) });
  const added = [];
  config.process.on('newListener', name => added.push(name));
  init(config);
  assert.deepEqual(added, []);
  assert.equal(config.process.listenerCount('uncaughtException'), 1);
  assert.equal(config.process.listenerCount('unhandledRejection'), 1);
  config.process.emit('uncaughtException', new Error('fatal'));
  assert.equal(getStats().sent, 0);
  finishSend({ ok: true });
  assert.equal(await exited, 1);
  assert.equal(getStats().sent, 1);
});

test('J12 unhandled rejections report error and non-error reasons without calling exit', async t => {
  const { config, calls, exits } = setup(t);
  config.process.emit('unhandledRejection', new Error('lost'));
  config.process.emit('unhandledRejection', 'also lost');
  await flush();
  assert.deepEqual(calls.map(c => c.event.message), ['Error: lost', 'Error: also lost']);
  assert.deepEqual(exits, []);
});

test('J13 middleware captures and forwards the original error exactly once', async t => {
  const { calls } = setup(t);
  const error = new Error('route');
  const forwarded = [];
  expressErrorHandler()(error, {}, {}, e => forwarded.push(e));
  assert.deepEqual(forwarded, [error]);
  await flush();
  assert.equal(calls.length, 1);
});

test('J14 flush has its own deadline and completes early once the queue drains', async t => {
  let finish;
  setup(t, { timeoutMs: 1000, fetch: () => new Promise(resolve => { finish = resolve; }) });
  const capture = captureException('waiting');
  await flush(20);
  assert.equal(getStats().sent, 0);
  assert.equal(getStats().failed, 0);
  const drained = flush();
  finish({ ok: true });
  await drained;
  await capture;
  assert.equal(getStats().sent, 1);
});

test('J15 close preserves other listeners and detaches from replaced emitters', t => {
  const external = () => {};
  const emitter = new EventEmitter().on('uncaughtException', external).on('unhandledRejection', external);
  const { config } = setup(t, { process: emitter });
  const other = new EventEmitter();
  init({ ...config, process: other });
  close();
  close();
  for (const name of ['uncaughtException', 'unhandledRejection']) {
    assert.deepEqual(emitter.listeners(name), [external]);
    assert.equal(other.listenerCount(name), 0);
  }
});

test('opt-in service heartbeat and exception delivery share the environment and report dependencies', async t => {
  const { calls, config } = setup(t, {
    service: 'checkout', environment: 'prod', dependencies: ['payments'], heartbeat: true,
  });
  await captureException(new Error('Checkout failed'));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://example.invalid/api/heartbeat');
  assert.equal(calls[0].request.redirect, 'error');
  assert.equal(calls[0].request.headers.Authorization, 'Bearer ' + config.apiKey);
  assert.deepEqual(calls[0].event, {service:'checkout',environment:'prod'});
  assert.equal(calls[1].event.service, 'checkout');
  assert.deepEqual(calls[1].event.dependencies, ['payments']);
});

test('closing a monitored SDK session stops its periodic heartbeat', t => {
  t.mock.timers.enable({apis:['setInterval']});
  const {calls} = setup(t, {service:'billing',heartbeat:true});
  t.mock.timers.tick(60000);
  assert.equal(calls.length,2);
  close();
  t.mock.timers.tick(60000);
  assert.equal(calls.length,2);
});
