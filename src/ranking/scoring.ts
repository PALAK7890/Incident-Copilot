import type { Nomination } from '../analysis/expansion.js';
import type { GitHubCommit } from '../github/types.js';
import { rankSuspects, type AnalysisFrame } from '../analysis/scoring.js';
import type { buildPrompt } from '../llm/prompt.js';
import type { LlmResult } from '../llm/response.js';

export interface Suspect {
  commitSha: string;
  nomination?: Nomination;
  deterministicScore: number;
  committedAt: string | Date | null;
}

export function blendScores(deterministic: number, confidence: number, weight = 0.4) {
  return Number((weight * deterministic + (1 - weight) * confidence).toFixed(4));
}

function commitTime(value: Suspect['committedAt']) {
  const time = value instanceof Date ? value.getTime() : Date.parse(value ?? '');
  return Number.isNaN(time) ? -Infinity : time;
}

type RawCommit = Omit<GitHubCommit, 'htmlUrl'>;
type RankingInput = {
  incident?: Parameters<typeof buildPrompt>[0]['incident'];
  llmValue: Pick<LlmResult, 'suspects'> | null;
  weight?: number;
} & ({ candidates: Suspect[]; frames?: AnalysisFrame[] } |
     { candidates: RawCommit[]; frames: AnalysisFrame[]; topN?: number });

function hasScores(candidates: Suspect[] | RawCommit[]): candidates is Suspect[] {
  return !candidates.length || 'deterministicScore' in candidates[0]!;
}

export function rankCandidates(input: RankingInput) {
  const { llmValue, weight = 0.4 } = input;
  const candidates = hasScores(input.candidates) ? input.candidates : rankSuspects(
    input.candidates.map(commit => ({ ...commit, htmlUrl: null })), input.frames ?? [],
    { topN: 'topN' in input ? input.topN ?? input.candidates.length : input.candidates.length },
  ).map(commit => ({ commitSha: commit.sha, deterministicScore: commit.score, nomination: commit.nomination, committedAt: commit.committedAt }));
  const judgments = new Map(llmValue?.suspects.map((judgment) => [judgment.commitSha, judgment]));
  return candidates.map((suspect) => {
    const judgment = judgments.get(suspect.commitSha);
    const llmConfidence = judgment?.confidence ?? (llmValue ? 0 : null);
    return {
      ...suspect,
      llmConfidence,
      llmReasoning: judgment?.reasoning ?? null,
      citations: judgment?.citations ?? null,
      finalScore: llmConfidence === null ? suspect.deterministicScore : blendScores(suspect.deterministicScore, llmConfidence, weight),
    };
  }).sort((a, b) => (!llmValue && (Number(a.nomination === 'risk_file') - Number(b.nomination === 'risk_file'))) || b.finalScore - a.finalScore || b.deterministicScore - a.deterministicScore ||
    commitTime(b.committedAt) - commitTime(a.committedAt))
    .map((suspect, index) => ({ ...suspect, rank: index + 1 }));
}

export function rankFinal(suspects: Suspect[], result: LlmResult) {
  return rankCandidates({ candidates: suspects, llmValue: result });
}
