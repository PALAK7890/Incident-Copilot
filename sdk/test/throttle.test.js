import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { init, close, captureException, getStats } from 'incident-copilot-sdk';

function configure(retryAfter) {
  let calls = 0;
  init({apiKey:'sdk-test', endpoint:'https://example.test', process:new EventEmitter(),
    clock:Date.now, dedupeWindowMs:0, fetch:async () => {
      calls++;
      return calls === 1
        ? new Response(null, {status:429, headers:retryAfter === null ? {} : {'Retry-After':retryAfter}})
        : new Response(null, {status:201});
    }});
  return () => calls;
}
test('L30 throttled sessions drop captures until the retry deadline then resume', async t => {
  t.mock.timers.enable({apis:['Date']});
  t.after(close);
  const calls = configure('30');
  await captureException('first');
  assert.equal(getStats().failed, 1);
  await captureException('second');
  t.mock.timers.tick(29999); await captureException('third');
  assert.equal(calls(), 1); assert.equal(getStats().droppedThrottled, 2);
  assert.equal(getStats().droppedDedupe, 0); assert.equal(getStats().droppedRateLimit, 0);
  t.mock.timers.tick(1); await captureException('fourth');
  assert.equal(calls(), 2); assert.equal(getStats().sent, 1);
});
test('L31 malformed retry hints use 60 seconds and large hints stop at 300', async t => {
  t.mock.timers.enable({apis:['Date']});
  t.after(close);
  for (const [header, seconds] of [[null,60],['soon',60],['-1',60],['0',60],['9999',300]]) {
    const calls = configure(header);
    await assert.doesNotReject(captureException('error'));
    t.mock.timers.tick(seconds * 1000 - 1); await captureException('error');
    assert.equal(calls(), 1); assert.equal(getStats().droppedThrottled, 1);
    t.mock.timers.tick(1); await captureException('error'); assert.equal(calls(), 2);
  }
});

test('a shorter retry hint from an overlapping send cannot shorten an active pause', async t => {
  t.mock.timers.enable({apis:['Date']});
  t.after(close);
  const replies = [];
  init({apiKey:'sdk-test', endpoint:'https://example.test', process:new EventEmitter(), clock:Date.now,
    dedupeWindowMs:0, fetch:() => new Promise(resolve => replies.push(resolve))});
  const first = captureException('first'), second = captureException('second');
  replies[0](new Response(null, {status:429, headers:{'Retry-After':'90'}}));
  await first;
  t.mock.timers.tick(5000);
  replies[1](new Response(null, {status:429, headers:{'Retry-After':'1'}}));
  await second;
  t.mock.timers.tick(84000);
  await captureException('still paused');
  assert.equal(replies.length, 2);
  assert.equal(getStats().droppedThrottled, 1);
  t.mock.timers.tick(1000);
  const resumed = captureException('resumed');
  replies[2](new Response(null, {status:201}));
  await resumed;
  assert.equal(getStats().sent, 1);
});
