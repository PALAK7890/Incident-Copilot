import assert from 'node:assert/strict';
import test from 'node:test';
import { abstentionRate, computeMetrics, estimateCost, percentile, rankOfCulprit, wilsonInterval } from '../src/eval/metrics.js';

test('E1 culprit rank is one based and missing commits have no rank', () => {
  assert.equal(rankOfCulprit(['a','b','c'], 'b'), 2);
  assert.equal(rankOfCulprit(['a'], 'b'), null);
});
test('E2 misses stay in metric denominators', () => {
  assert.deepEqual(computeMetrics([1,2,4,null]), { n: 4, top1: 0.25, top3: 0.5, mrr: 0.4375 });
});
test('E3 empty sample yields zeros', () => {
  assert.deepEqual(computeMetrics([]), { n: 0, top1: 0, top3: 0, mrr: 0 });
});
test('E4 all misses yield zero retrieval quality', () => {
  assert.deepEqual(computeMetrics([null,null]), { n: 2, top1: 0, top3: 0, mrr: 0 });
});
test('E5 abstention uses a strict cutoff', () => {
  assert.equal(abstentionRate([0.2,0.3,0.9], 0.5), 0.6667);
  assert.equal(abstentionRate([0.5]), 0);
  assert.equal(abstentionRate([]), 0);
});
test('E6 wilson interval covers sampling uncertainty', () => {
  const [low, high] = wilsonInterval(8,10);
  assert.ok(Math.abs(low - 0.4901) < 0.001 && Math.abs(high - 0.9433) < 0.001);
  assert.deepEqual(wilsonInterval(0,0), [0,0]);
});
test('E7 nearest rank percentiles clamp to sample bounds', () => {
  const values = [300,100,200,500,400];
  assert.equal(percentile(values,50), 300);
  assert.equal(percentile(values,95), 500);
  assert.equal(percentile([],50), 0);
});
test('E8 cost requires both prices and uses million token units', () => {
  const usages = [{inputTokens: 1000000, outputTokens: 100000}];
  assert.equal(estimateCost(usages, {}), null);
  assert.equal(estimateCost(usages, {inPerMTok: 3, outPerMTok: 15}), 4.5);
});
