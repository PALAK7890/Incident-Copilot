import { expandCandidates, type RankedSuspect } from './expansion.js';
import type { GitHubCommit } from '../github/types.js';
import type { StackFrame } from '../fingerprint.js';
import { parsePatchHunks } from './patch.js';
import { pathMatches } from './paths.js';

export type AnalysisFrame = Pick<StackFrame, 'file' | 'functionName' | 'line'> & { inApp: boolean };

export interface StackEvidence {
  frameIndex: number;
  function: string;
  file: string;
  line: number;
  matchedRepoPath: string;
  fileMatched: boolean;
  lineMatched: boolean;
}

export function scoreCommit(commit: GitHubCommit, frames: AnalysisFrame[]) {
  const appFrames = frames.map((frame, frameIndex) => ({ frame, frameIndex }))
    .filter(({ frame }) => frame.inApp).slice(0, 10);
  const files = commit.files.map((file) => ({ ...file, hunks: parsePatchHunks(file.patch) }));
  const evidence: StackEvidence[] = [];
  let total = 0;
  for (const [appIndex, { frame, frameIndex }] of appFrames.entries()) {
    const matches = files.filter((file) => pathMatches(frame.file, file.filename));
    const lineMatch = matches.find((file) =>
      file.hunks.some(({ start, end }) => frame.line >= start - 3 && frame.line <= end + 3));
    const match = lineMatch ?? matches[0];
    if (!match) continue;

    total += (lineMatch ? 1 : 0.4) / (appIndex + 1);
    evidence.push({
      frameIndex, function: frame.functionName, file: frame.file, line: frame.line,
      matchedRepoPath: match.filename, fileMatched: true, lineMatched: Boolean(lineMatch),
    });
  }
  return { score: Number(Math.min(1, total).toFixed(4)), evidence };
}

function commitTime(value: string | null) {
  const time = Date.parse(value ?? '');
  return Number.isNaN(time) ? -Infinity : time;
}

export function rankSuspects(commits: GitHubCommit[], frames: AnalysisFrame[], { topN }: { topN: number }) {
  const appFrames = frames.filter(frame => frame.inApp);
  const matched: RankedSuspect[] = commits.map(commit => ({ ...commit, ...scoreCommit(commit, appFrames) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || commitTime(b.committedAt) - commitTime(a.committedAt)
      || (a.sha < b.sha ? -1 : Number(a.sha > b.sha)))
    .slice(0, topN)
    .map(({ files: _files, ...suspect }, index) => ({ ...suspect, nomination: 'stack_match', deterministicScore: suspect.score, rank: index + 1 }));
  return expandCandidates({matched, commits, frames, topN});
}
