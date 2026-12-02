import type { AnalysisFrame } from '../analysis/scoring.js';
import type { buildPrompt } from '../llm/prompt.js';
import type { LlmResult } from '../llm/response.js';

export interface Suspect {
  commitSha: string;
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

export function rankCandidates({ candidates, llmValue, weight = 0.4 }: {
  incident?: Parameters<typeof buildPrompt>[0]['incident'];
  frames?: AnalysisFrame[];
  candidates: Suspect[];
  llmValue: Pick<LlmResult, 'suspects'> | null;
  weight?: number;
}) {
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
  }).sort((a, b) => b.finalScore - a.finalScore || b.deterministicScore - a.deterministicScore ||
    commitTime(b.committedAt) - commitTime(a.committedAt))
    .map((suspect, index) => ({ ...suspect, rank: index + 1 }));
}

export function rankFinal(suspects: Suspect[], result: LlmResult) {
  return rankCandidates({ candidates: suspects, llmValue: result });
}
