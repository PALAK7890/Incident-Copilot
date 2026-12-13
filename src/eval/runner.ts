import { analysisConfig } from '../analysis/config.js';
import { rankSuspects } from '../analysis/scoring.js';
import { parseAnalysisFrames } from '../fingerprint.js';
import type { LlmClient, TokenUsage } from '../llm/client.js';
import { LlmError } from '../llm/error.js';
import { buildPrompt } from '../llm/prompt.js';
import type { LlmResult } from '../llm/response.js';
import { prepareReviewCandidates, reviewSuspects } from '../ranking/review.js';
import { rankCandidates, type Suspect } from '../ranking/scoring.js';
import { computeMetrics, rankOfCulprit } from './metrics.js';
import type { Scenario } from './scenarios.js';

export interface Observation {
  id: string;
  bugClass: string;
  tag: Scenario['tag'];
  expectedCulprit: string | null;
  candidates: Suspect[];
  llmValue: Pick<LlmResult, 'suspects'> | null;
  status: 'deterministic' | 'reviewed' | 'empty_shortlist' | 'llm_failed';
  error?: string;
  calls: { ms: number; usage?: TokenUsage }[];
}

export function prepare(scenario: Scenario, config: ReturnType<typeof analysisConfig>) {
  const frames = parseAnalysisFrames(scenario.stack);
  const commits = scenario.commits.map((commit) => ({ ...commit, htmlUrl: null }));
  const shortlist = rankSuspects(commits, frames, config);
  const candidates = shortlist.map((s) => ({ commitSha: s.sha, deterministicScore: s.score, nomination: s.nomination, committedAt: s.committedAt }));
  const review = prepareReviewCandidates(commits, shortlist.slice(0, config.llm.maxSuspects).map((s) => ({
    commitSha: s.sha, deterministicScore: s.score, nomination: s.nomination, evidence: s.evidence,
  })));
  return { candidates, promptInput: { incident: scenario.incident, frames, candidates: review } };
}

export async function evaluate(scenarios: Scenario[], llm: LlmClient | null, config = analysisConfig(), clock = () => performance.now()) {
  const results: Observation[] = [];
  for (const scenario of scenarios) {
    const { candidates, promptInput } = prepare(scenario, config);
    const { id, bugClass, tag, expectedCulprit } = scenario;
    const row: Observation = { id, bugClass, tag, expectedCulprit, candidates, llmValue: null, calls: [], status: 'deterministic' };
    results.push(row);
    if (!llm) continue;
    if (!candidates.length) { row.status = 'empty_shortlist'; continue; }
    const measured: LlmClient = {
      async complete(prompt) {
        const start = clock();
        let usage: TokenUsage | undefined;
        try {
          return await llm.complete(prompt, (value) => { usage = value; });
        } finally {
          row.calls.push({ ms: Math.max(0, Math.round(clock() - start)), usage });
        }
      },
    };
    try {
      const prompt = buildPrompt(promptInput, { maxChars: config.llm.maxPromptChars });
      const parsed = await reviewSuspects(measured, prompt);
      if (parsed.ok) {
        row.status = 'reviewed';
        row.llmValue = { suspects: parsed.value.suspects };
      } else {
        row.status = 'llm_failed';
        row.error = 'invalid_response';
      }
    } catch (error) {
      if (!(error instanceof LlmError || error instanceof RangeError)) throw error;
      row.status = 'llm_failed';
      row.error = error instanceof LlmError ? error.code : 'prompt_budget_exceeded';
    }
  }
  return results;
}

export function scores(row: Observation, weight: number, deterministic = false) {
  const ranking = rankCandidates({ candidates: row.candidates, weight, llmValue: deterministic ? null : row.llmValue });
  return {
    rank: row.expectedCulprit === null ? null : rankOfCulprit(ranking.map((s) => s.commitSha), row.expectedCulprit),
    topScore: ranking[0]?.finalScore ?? 0,
  };
}

export function sweepWeights(rows: Observation[], weights = [0, 0.25, 0.4, 0.5, 0.75, 1]) {
  const answerable = rows.filter((row) => row.tag !== 'mined' && row.expectedCulprit !== null);
  return weights.map((weight) => ({
    weight, ...computeMetrics(answerable.map((row) => scores(row, weight).rank)),
  }));
}

export function pickBestWeight(sweep: ReturnType<typeof sweepWeights>) {
  return [...sweep].sort((a, b) => b.top3 - a.top3 || b.mrr - a.mrr ||
    Math.abs(a.weight - 0.4) - Math.abs(b.weight - 0.4))[0]?.weight ?? null;
}
