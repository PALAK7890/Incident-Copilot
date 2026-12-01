import assert from 'node:assert/strict';
import test from 'node:test';
import { rankSuspects, scoreCommit, type AnalysisFrame } from '../src/analysis/scoring.js';
import type { ChangedFile, GitHubCommit } from '../src/github/types.js';

const top: AnalysisFrame = { file: 'src/top.js', line: 42, functionName: 'pay', inApp: true };
const second = { ...top, file: 'src/second.js' };
const changed = (filename: string, patch?: string): ChangedFile => ({ filename, status: 'modified', patch });
const commit = (...files: ChangedFile[]): GitHubCommit => ({
  sha: 'sha', files, message: 'Update checkout', author: null, committedAt: null, htmlUrl: null,
});
const hunk = '@@ -1 +42 @@';

test('11: awards a file-only match 0.4', () => {
  assert.equal(scoreCommit(commit(changed('src/top.ts')), [top]).score, 0.4);
});

test('12: reports evidence for the best matching file and line', () => {
  const result = scoreCommit(commit(changed('src/top.ts'), changed('server/src/top.ts', hunk)), [top]);
  assert.deepEqual(result, {
    score: 1,
    evidence: [{
      frameIndex: 0, function: 'pay', file: 'src/top.js', line: 42,
      matchedRepoPath: 'server/src/top.ts', fileMatched: true, lineMatched: true,
    }],
  });
});

test('13: includes exactly three lines of tolerance on either side', () => {
  const candidate = commit(changed('src/top.ts', hunk));
  for (const line of [39, 45]) assert.equal(scoreCommit(candidate, [{ ...top, line }]).score, 1);
  for (const line of [38, 46]) assert.equal(scoreCommit(candidate, [{ ...top, line }]).score, 0.4);
});

test('14: halves the second app frame line match', () => {
  assert.equal(scoreCommit(commit(changed('src/second.ts', hunk)), [top, second]).score, 0.5);
});

test('15: halves the second app frame file-only match', () => {
  assert.equal(scoreCommit(commit(changed('src/second.ts')), [top, second]).score, 0.2);
});

test('16: sums file matches across frames', () => {
  assert.equal(scoreCommit(commit(changed('src/top.ts'), changed('src/second.ts')), [top, second]).score, 0.6);
});

test('17: caps the total at one', () => {
  assert.equal(scoreCommit(commit(changed('src/top.ts', hunk), changed('src/second.ts')), [top, second]).score, 1);
});

test('18: skips non-app frames in the weight and limits scoring to ten app frames', () => {
  const dependency = { ...top, file: 'node_modules/dependency.js', inApp: false };
  const candidate = commit(changed('src/top.ts', hunk));
  const result = scoreCommit(candidate, [dependency, top]);
  assert.equal(result.score, 1);
  assert.equal(result.evidence[0]?.frameIndex, 1);
  assert.equal(scoreCommit(candidate, [...Array<AnalysisFrame>(10).fill(second), top]).score, 0);
});

test('19: excludes commits with no evidence', () => {
  assert.deepEqual(rankSuspects([commit(changed('src/other.ts'))], [top], { topN: 5 }), []);
});

test('20: ranks by score, then newest time, and caps the result count', () => {
  const candidates = [
    { ...commit(changed('src/top.ts')), sha: 'older', committedAt: '2026-01-01T00:00:00Z' },
    { ...commit(changed('src/top.ts')), sha: 'newer', committedAt: '2026-02-01T00:00:00Z' },
    { ...commit(changed('src/top.ts', hunk)), sha: 'best', committedAt: null },
  ];
  const result = rankSuspects(candidates, [top], { topN: 2 });
  assert.deepEqual(result.map(({ sha, rank }) => ({ sha, rank })), [
    { sha: 'best', rank: 1 }, { sha: 'newer', rank: 2 },
  ]);
});
