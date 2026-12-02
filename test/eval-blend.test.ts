import assert from 'node:assert/strict';
import test from 'node:test';
import { analysisConfig } from '../src/analysis/config.js';
import { blendScores, rankCandidates } from '../src/ranking/scoring.js';
import { pickBestWeight, sweepWeights, type Observation } from '../src/eval/runner.js';

const candidates = [
  { commitSha: 'a', deterministicScore: 0.6, committedAt: null },
  { commitSha: 'b', deterministicScore: 0.4, committedAt: null },
];
const llmValue = { suspects: candidates.map(({commitSha},i) => ({
  commitSha, confidence: i === 0 ? 0.2 : 0.95, reasoning: 'judgment', citations: [],
})) };
const row: Observation = {id:'test', tag:'hard', bugClass:'example', expectedCulprit:'b', calls:[], status:'reviewed', candidates, llmValue};

test('E9 blending defaults preserve production scores', () => {
  assert.equal(blendScores(1,0.5),0.7);
  assert.equal(blendScores(0.4,0.9),0.7);
  assert.equal(blendScores(0.5,0),0.2);
});
test('E10 blend endpoints isolate each source', () => {
  assert.equal(blendScores(0.6,0.2,1),0.6);
  assert.equal(blendScores(0.6,0.2,0),0.2);
});
test('E11 validates deterministic weight in settings', () => {
  for (const value of [undefined,'1.5','-1','abc',' ']) {
    assert.equal(analysisConfig({ LLM_DETERMINISTIC_WEIGHT: value }).deterministicWeight, 0.4);
  }
  assert.equal(analysisConfig({ LLM_DETERMINISTIC_WEIGHT: '0.7' }).deterministicWeight, 0.7);
});
test('E12 weights change the ranking of competing judgments', () => {
  const rank = (weight: number) => rankCandidates({ candidates, llmValue, weight });
  assert.deepEqual(rank(0.4).map(s => [s.commitSha,s.finalScore]), [['b',0.73],['a',0.36]]);
  assert.deepEqual(rank(1).map(s => s.commitSha), ['a','b']);
  assert.deepEqual(rank(0).map(s => s.commitSha), ['b','a']);
});
test('E13 sweep reuses existing judgments', () => {
  assert.deepEqual(sweepWeights([row],[0,0.25,0.4,1]).map(m => m.top1), [1,1,1,0]);
});
test('E14 sweep tie breaks prefer retrieval then mrr then the default', () => {
  const entry = (weight: number, top3: number, mrr: number) => ({weight,n:1,top1:0,top3,mrr});
  assert.equal(pickBestWeight([entry(1,0,1),entry(0.5,1,0.2),entry(0.25,1,0.4),entry(0.4,1,0.4)]),0.4);
});
test('E15 absent judgments retain deterministic scores', () => {
  const result = rankCandidates({ candidates: [...candidates].reverse(), llmValue: null, weight: 0 });
  assert.deepEqual(result.map(s => [s.commitSha,s.finalScore,s.llmConfidence]), [['a',0.6,null],['b',0.4,null]]);
});
