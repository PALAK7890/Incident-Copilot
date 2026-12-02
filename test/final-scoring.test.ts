import assert from 'node:assert/strict';
import test from 'node:test';
import { blendScores, rankFinal } from '../src/ranking/scoring.js';

test('59: blends deterministic scores with model confidence', () => {
  assert.equal(blendScores(1, 0.5), 0.7);
  assert.equal(blendScores(0.4, 0.9), 0.7);
  assert.equal(blendScores(0.5, 0), 0.2);
});
test('60: uses deterministic score and recency to break final score ties', () => {
  const suspects = [
    { commitSha: 'low', deterministicScore: 0.4, committedAt: null },
    { commitSha: 'high', deterministicScore: 1, committedAt: '2026-01-02T00:00:00Z' },
    { commitSha: 'older', deterministicScore: 1, committedAt: '2026-01-01T00:00:00Z' },
    { commitSha: 'unmentioned', deterministicScore: 0.5, committedAt: null },
  ];
  const result = rankFinal(suspects, {
    summary: 'Checkout', rootCause: '',
    suspects: [['low', 0.9], ['high', 0.5], ['older', 0.5]].map(([sha, confidence]) => ({
      commitSha: String(sha), confidence: Number(confidence), reasoning: 'Changed checkout', citations: [],
    })),
  });
  assert.deepEqual(result.map(({ commitSha, rank, finalScore }) => [commitSha, rank, finalScore]), [
    ['high', 1, 0.7], ['older', 2, 0.7], ['low', 3, 0.7], ['unmentioned', 4, 0.2],
  ]);
  assert.equal(result[3]?.llmConfidence, 0);
  assert.equal(result[3]?.llmReasoning, null);
});
