import assert from 'node:assert/strict';
import test from 'node:test';
import { createRateLimiter } from '../src/ratelimit/bucket.js';
import { normalizeIp, secondsUntilNextUtcMidnight } from '../src/ratelimit/address.js';

function bucket(limit: number, maxKeys = 100) {
  let now = 0;
  return {limiter: createRateLimiter({limit, maxKeys, clock: () => now}), advance(ms: number) { now += ms; }};
}

test('L1 a full bucket admits exactly its capacity', () => {
  const {limiter} = bucket(3);
  assert.deepEqual([1,2,3,4].map(() => limiter.take('x').allowed), [true,true,true,false]);
});
test('L2 refill is continuous and never exceeds capacity', () => {
  const {limiter, advance} = bucket(3);
  for (let i = 0; i < 3; i++) limiter.take('x');
  advance(19999); assert.equal(limiter.take('x').allowed, false);
  advance(1); assert.equal(limiter.take('x').allowed, true);
  assert.equal(limiter.take('x').allowed, false);
  advance(600000); assert.equal(limiter.peek('x').remaining, 3);
});
test('L3 retry seconds round up to the next token', () => {
  for (const [limit, seconds] of [[60,1],[6,10]] as const) {
    const {limiter, advance} = bucket(limit);
    for (let i = 0; i < limit; i++) assert.equal(limiter.take('x').retryAfterSec, 0);
    assert.equal(limiter.take('x').retryAfterSec, seconds);
    advance(1); assert.equal(limiter.peek('x').retryAfterSec, seconds);
  }
});
test('L4 buckets have independent balances', () => {
  const {limiter} = bucket(1);
  limiter.take('a'); assert.equal(limiter.take('a').allowed, false);
  assert.equal(limiter.take('b').allowed, true);
});
test('L5 peeking never spends tokens or allocates for a new key', () => {
  const {limiter} = bucket(3);
  limiter.peek('absent'); assert.equal(limiter.size, 0);
  limiter.take('x');
  for (let i = 0; i < 10; i++) assert.equal(limiter.peek('x').remaining, 2);
  assert.equal(limiter.take('x').remaining, 1);
});
test('L6 bounded storage evicts full buckets before the least recently used active one', () => {
  const {limiter, advance} = bucket(2, 2);
  limiter.take('empty'); limiter.take('empty'); limiter.take('half');
  advance(30000); limiter.take('new'); // half has refilled; empty still owes one token.
  assert.equal(limiter.peek('empty').remaining, 1);
  limiter.take('newer'); // the peek moved empty to the back.
  assert.equal(limiter.peek('new').remaining, 2);
  assert.equal(limiter.peek('empty').remaining, 1);
  const {limiter: bounded} = bucket(5);
  for (let i = 0; i < 1000; i++) { bounded.take(String(i)); assert.ok(bounded.size <= 100); }
});
test('L7 a disabled limiter holds no state', () => {
  const {limiter} = bucket(0);
  for (let i = 0; i < 100; i++) assert.equal(limiter.take(String(i)).allowed, true);
  assert.equal(limiter.size, 0);
});
test('L8 normalize IPv4, mapped IPv4 and IPv6 /64 addresses', () => {
  for (const [ip,want] of [
    ['::ffff:1.2.3.4','1.2.3.4'], ['1.2.3.4','1.2.3.4'], ['::FFFF:0102:0304','1.2.3.4'],
    ['2001:db8:1:2:3:4:5:6','2001:db8:1:2'], ['2001:0DB8::1','2001:db8:0:0'],
    ['::','0:0:0:0'], ['', 'unknown'], [undefined, 'unknown'],
  ] as const) assert.equal(normalizeIp(ip), want);
});
test('L9 midnight resets always yield a positive integer number of seconds', () => {
  for (const [time, seconds] of [['23:59:30',30],['00:00:00',86400],['23:59:59.999',1]] as const)
    assert.equal(secondsUntilNextUtcMidnight(Date.parse('2024-02-29T' + time + 'Z')), seconds);
});
