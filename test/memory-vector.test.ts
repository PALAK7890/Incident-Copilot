import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStack } from '../src/fingerprint.js';
import { buildEmbeddingText, hashEmbed, cosineSimilarity, toVectorLiteral } from '../src/memory/vector.js';
import { selectSimilar, regressionOf, type SimilarIncident } from '../src/memory/selection.js';

const input = (line: number) => ({errorType:'RangeError', message:'User 123', frames: parseStack(
  ['    at dep (/app/node_modules/lib/a.js:2:3)', '    at sys (node:fs:1:2)',
    ...Array.from({length:7}, (_,i) => '    at fn' + i + ' (/srv/src/u.js:' + line + ':1)')].join('\n'))});
test('M1 frame line numbers do not affect embedding input', () => {
  assert.equal(buildEmbeddingText(input(42)), buildEmbeddingText(input(57)));
});
test('M2 normalize the message and retain the first five application frames', () => {
  assert.equal(buildEmbeddingText(input(1)), 'type: RangeError\nmessage: User <n>\nframes: ' +
    Array.from({length:5}, (_,i) => 'fn' + i + '@src/u.js').join(' > '));
});
test('M3 redact credentials and cap input length', () => {
  const secret = 'ghp_' + 'A'.repeat(36);
  const result = buildEmbeddingText({...input(2), message:secret + 'x '.repeat(3000)});
  assert.equal(result.length, 2000);
  assert.ok(!result.includes(secret) && result.includes('[REDACTED]'));
});
const words = 'oak walnut cherry maple willow pine larch birch aspen cedar spruce ash';
const vector = hashEmbed(words);
test('M4 local vectors are deterministic and normalized', () => {
  assert.equal(vector.length,1536);
  assert.deepEqual(hashEmbed(words.toUpperCase()),vector);
  assert.ok(Math.abs(Math.hypot(...vector)-1) < 1e-9);
});
test('M5 identical text has cosine one', () => assert.ok(Math.abs(cosineSimilarity(vector,hashEmbed(words))-1)<1e-9));
test('M6 an extra token preserves high cosine', () => assert.ok(cosineSimilarity(vector,hashEmbed(words+' fir')) > .9));
test('M7 unrelated vocabularies have low cosine', () => assert.ok(cosineSimilarity(vector,
  hashEmbed('barge yacht sloop canoe kayak scow ferry dinghy trawler submarine speedboat tug')) < .2));
test('M8 empty input stays finite and has zero cosine', () => {
  const empty = hashEmbed('');
  assert.ok(empty.every(v => v===0));
  assert.equal(cosineSimilarity(empty,empty),0);
  assert.equal(cosineSimilarity(vector,empty),0);
});
test('M9 invalid vectors are rejected before use', () => {
  assert.throws(() => cosineSimilarity([1],[]));
  assert.equal(toVectorLiteral([1,-.5],2),'[1,-0.5]');
  for (const values of [[1],[NaN,0],[0,Infinity]]) assert.throws(() => toVectorLiteral(values,2));
});
function match(id: string, score: number, same = false, status: 'open'|'resolved' = 'open'): SimilarIncident {
  return {incidentId:id,title:id,status,similarity:score,sameFingerprint:same, eventCount:1,
    lastSeen:'2020-01-01',resolvedAt:null,resolutionNote:null,fixCommitSha:null};
}
test('M10 fingerprint, recency, threshold, tie, rounding and k determine display order', () => {
  const rows = [match('a',.90008), match('b',.90008), match('c',.1,true), match('d',.49),
    {...match('e',.01,true),resolvedAt:'2022-02-02'}, match('f',.5)];
  const sorted = selectSimilar(rows,{k:4,minSimilarity:.5});
  assert.deepEqual(sorted.map(r => r.incidentId),['e','c','b','a']);
  assert.equal(sorted[2]?.similarity,.9001);
  assert.deepEqual(selectSimilar(rows,{k:20,minSimilarity:.5}).map(r => r.incidentId),['e','c','b','a','f']);
});
test('M11 regression selects only the latest resolved fingerprint match', () => {
  const a = match('a',1,true,'resolved'), b = match('b',1,true,'resolved');
  assert.equal(regressionOf([match('other',1,false,'resolved'),match('open',1,true)]),null);
  assert.equal(regressionOf([]),null);
  assert.equal(regressionOf([{...a,lastSeen:'2025-01-01'},{...b,resolvedAt:'2020-01-02'}]),'b');
  assert.equal(regressionOf([{...a,resolvedAt:'2024-04-01'},{...b,resolvedAt:'2024-01-01'}]),'a');
});
