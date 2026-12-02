import { GitHubError } from './error.js';
import type { CommitWindow, GitHubCommit, GitHubSource } from './types.js';

export async function fetchCandidateCommits(github: GitHubSource, repo: string, window: CommitWindow) {
  const summaries = await github.listCommits(repo, window);
  const shas = [...new Set(summaries.map(({ sha }) => sha))].slice(0, window.perPage);
  return fetchCommitDetails(github, repo, shas);
}

export async function fetchCommitDetails(github: Pick<GitHubSource, 'getCommit'>, repo: string, shas: string[]) {
  const commits = new Map<string, GitHubCommit>();
  for (let offset = 0; offset < shas.length; offset += 5) {
    const results = await Promise.allSettled(shas.slice(offset, offset + 5)
      .map((sha) => github.getCommit(repo, sha)));
    for (const result of results) {
      if (result.status === 'fulfilled') commits.set(result.value.sha, result.value);
      else if (!(result.reason instanceof GitHubError && result.reason.code === 'not_found')) throw result.reason;
    }
  }
  return [...commits.values()];
}
