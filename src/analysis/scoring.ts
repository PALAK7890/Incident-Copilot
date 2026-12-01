import type { GitHubCommit } from '../github/types.js';
import type { StackFrame } from '../fingerprint.js';
import { parsePatchHunks } from './patch.js';
import { pathMatches } from './paths.js';

export type AnalysisFrame = Pick<StackFrame, 'file' | 'functionName' | 'line'> & { inApp: boolean };

interface Evidence {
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
  const evidence: Evidence[] = [];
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
