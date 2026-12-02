import type { Pool } from 'pg';
import { parseStack } from '../fingerprint.js';
import { GitHubError } from '../github/error.js';
import type { GitHubSource } from '../github/types.js';
import { fetchCandidateCommits } from '../github/commits.js';
import { analysisConfig } from './config.js';
import { rankSuspects } from './scoring.js';
import { failAnalysis, loadAnalysisInput, saveSuspects } from './store.js';

export interface AnalysisDeps {
  db: Pool;
  github: GitHubSource;
  config?: ReturnType<typeof analysisConfig>;
}

export async function analyzeIncident(incidentId: string, { db, github, config = analysisConfig() }: AnalysisDeps, token?: string) {
  const input = await loadAnalysisInput(db, incidentId);
  if (!input) return;
  if (input.github_repo === null) {
    await failAnalysis(db, incidentId, 'no_github_repo', token);
    return;
  }

  const frames = parseStack(input.stack_trace ?? '').map((frame) => ({ ...frame, inApp: true }));
  const until = input.first_seen;
  const since = new Date(until.getTime() - config.lookbackDays * 86_400_000);
  try {
    const commits = await fetchCandidateCommits(github, input.github_repo, {
      sha: input.release ?? undefined,
      since: since.toISOString(),
      until: until.toISOString(),
      perPage: config.maxCommits,
    });
    await saveSuspects(db, incidentId, rankSuspects(commits, frames, config), token);
  } catch (error) {
    if (!(error instanceof GitHubError)) throw error;
    await failAnalysis(db, incidentId, error.code, token);
  }
}
