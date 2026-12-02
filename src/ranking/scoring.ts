import type { LlmResult } from '../llm/response.js';

interface Suspect {
  commitSha: string;
  deterministicScore: number;
  committedAt: string | Date | null;
}

export function blendScores(deterministic: number, confidence: number) {
  return Number((0.4 * deterministic + 0.6 * confidence).toFixed(4));
}

function commitTime(value: Suspect['committedAt']) {
  const time = value instanceof Date ? value.getTime() : Date.parse(value ?? '');
  return Number.isNaN(time) ? -Infinity : time;
}

export function rankFinal(suspects: Suspect[], result: LlmResult) {
  const judgments = new Map(result.suspects.map((judgment) => [judgment.commitSha, judgment]));
  return suspects.map((suspect) => {
    const judgment = judgments.get(suspect.commitSha);
    const llmConfidence = judgment?.confidence ?? 0;
    return {
      ...suspect,
      llmConfidence,
      llmReasoning: judgment?.reasoning ?? null,
      citations: judgment?.citations ?? null,
      finalScore: blendScores(suspect.deterministicScore, llmConfidence),
    };
  }).sort((a, b) => b.finalScore - a.finalScore || b.deterministicScore - a.deterministicScore ||
    commitTime(b.committedAt) - commitTime(a.committedAt))
    .map((suspect, index) => ({ ...suspect, rank: index + 1 }));
}
