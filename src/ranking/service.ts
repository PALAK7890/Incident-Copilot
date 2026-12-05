import { findSimilar } from '../memory/search.js';
import { memoryConfig } from '../memory/config.js';
import { inTransaction } from '../db.js';
import { rankingBudget } from './budget.js';
import { rankCandidates } from './scoring.js';
import type { Pool } from 'pg';
import type { analysisConfig } from '../analysis/config.js';
import { parseStack } from '../fingerprint.js';
import { fetchCommitDetails } from '../github/commits.js';
import { GitHubError } from '../github/error.js';
import type { GitHubSource } from '../github/types.js';
import type { LlmClient } from '../llm/client.js';
import { LlmError } from '../llm/error.js';
import { buildPrompt } from '../llm/prompt.js';
import { prepareReviewCandidates, promptKey, reviewSuspects } from './review.js';
import { finishWithoutRanking } from './state.js';
import { loadRankingInput, saveRanking, writeRanking } from './store.js';

export interface RankingDeps {
  db: Pool;
  github: Pick<GitHubSource, 'getCommit'>;
  llm: LlmClient | null;
  config: Pick<ReturnType<typeof analysisConfig>, 'llm' | 'llmProvider' | 'deterministicWeight' | 'dailyLlmLimit'>;
}

export async function rankIncident(incidentId: string, { db, github, llm, config }: RankingDeps, token?: string) {
  const { incident, suspects } = await loadRankingInput(db, incidentId);
  if (!incident) return;
  if (!suspects.length || !llm) {
    await finishWithoutRanking(db, incidentId, 'skipped', undefined, token);
    return;
  }
  if (!incident.github_repo) {
    await finishWithoutRanking(db, incidentId, 'failed', 'no_github_repo', token);
    return;
  }

  try {
    const shortlist = suspects.slice(0, config.llm.maxSuspects);
    const commits = await fetchCommitDetails(github, incident.github_repo, shortlist.map((suspect) => suspect.commitSha));
    const candidates = prepareReviewCandidates(commits, shortlist);
    if (!candidates.length) {
      await finishWithoutRanking(db, incidentId, 'skipped', undefined, token);
      return;
    }
    const stack = incident.stack_trace ?? '';
    const { similar } = await findSimilar(incidentId, incident.project_id, { db, ...memoryConfig() });
    const prompt = buildPrompt({
      incident: {
        title: incident.message, message: incident.latest_message ?? incident.message,
        errorType: /^\s*([\w.]+(?:Error|Exception)|Error)(?=[:\s]|$)/.exec(stack)?.[1] ?? '',
      },
      frames: parseStack(stack).map((frame) => ({ ...frame, inApp: true })),
      candidates, history: similar,
    }, { maxChars: config.llm.maxPromptChars });

    const hash = promptKey(prompt, config.llmProvider, config.llm.model);
    const cached = incident.llm_input_hash === hash ? incident.llm_result : null;
    const rank = (value: NonNullable<typeof cached>) =>
      rankCandidates({ candidates: suspects, llmValue: value, weight: config.deterministicWeight });
    if (cached) {
      await saveRanking(db, incidentId, rank(cached), hash, cached, token, true);
      return;
    }
    await inTransaction(db, async client => {
      const budget = await rankingBudget(client, incident.project_id, incidentId, config.dailyLlmLimit, token);
      if (budget === 'lost_claim') return;
      if (budget === 'daily_limit') {
        await finishWithoutRanking(client, incidentId, 'skipped', 'daily_limit', token);
        return;
      }
      const parsed = await reviewSuspects(llm, prompt);
      if (!parsed.ok) {
        await finishWithoutRanking(client, incidentId, 'failed', 'invalid_response', token);
        return;
      }
      await writeRanking(client, incidentId, rank(parsed.value), hash, parsed.value, false, token);
    });
  } catch (error) {
    if (!(error instanceof LlmError || error instanceof GitHubError)) throw error;
    await finishWithoutRanking(db, incidentId, 'failed', error.code, token);
  }
}
