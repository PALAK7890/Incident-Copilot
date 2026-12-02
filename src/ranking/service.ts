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
import { promptKey, reviewSuspects } from './review.js';
import { finishWithoutRanking } from './state.js';
import { loadRankingInput, saveRanking } from './store.js';

export interface RankingDeps {
  db: Pool;
  github: Pick<GitHubSource, 'getCommit'>;
  llm: LlmClient | null;
  config: Pick<ReturnType<typeof analysisConfig>, 'llm' | 'deterministicWeight'>;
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
    const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
    const candidates = shortlist.flatMap((suspect) => {
      const commit = bySha.get(suspect.commitSha);
      if (!commit) return [];
      const matched = new Set(suspect.evidence.map((item) => item.matchedRepoPath));
      return [{
        ...commit, deterministicScore: suspect.deterministicScore,
        files: commit.files.map((file) => ({ ...file, matched: matched.has(file.filename) })),
      }];
    });
    if (!candidates.length) {
      await finishWithoutRanking(db, incidentId, 'skipped', undefined, token);
      return;
    }
    const stack = incident.stack_trace ?? '';
    const prompt = buildPrompt({
      incident: {
        title: incident.message, message: incident.latest_message ?? incident.message,
        errorType: /^\s*([\w.]+(?:Error|Exception)|Error)(?=[:\s]|$)/.exec(stack)?.[1] ?? '',
      },
      frames: parseStack(stack).map((frame) => ({ ...frame, inApp: true })),
      candidates,
    }, { maxChars: config.llm.maxPromptChars });

    const hash = promptKey(prompt);
    let result = incident.llm_input_hash === hash ? incident.llm_result : null;
    if (!result) {
      const parsed = await reviewSuspects(llm, prompt);
      if (!parsed.ok) {
        await finishWithoutRanking(db, incidentId, 'failed', 'invalid_response', token);
        return;
      }
      result = parsed.value;
    }
    const ranked = rankCandidates({ candidates: suspects, llmValue: result, weight: config.deterministicWeight });
    await saveRanking(db, incidentId, ranked, hash, result, token);
  } catch (error) {
    if (!(error instanceof LlmError || error instanceof GitHubError)) throw error;
    await finishWithoutRanking(db, incidentId, 'failed', error.code, token);
  }
}
