import type { Nomination, RiskEvidence } from '../analysis/expansion.js';
import type { LlmProvider } from '../config/provider.js';
import type { GitHubCommit } from '../github/types.js';
import { createHash } from 'node:crypto';
import type { LlmClient } from '../llm/client.js';
import type { buildPrompt } from '../llm/prompt.js';
import { parseLlmResponse } from '../llm/response.js';

export async function reviewSuspects(llm: LlmClient, prompt: ReturnType<typeof buildPrompt>) {
  const { system, user, includedFiles } = prompt;
  const first = parseLlmResponse(await llm.complete({ system, user }), includedFiles);
  if (first.ok) return first;

  return parseLlmResponse(await llm.complete({
    system,
    user: user + '\n\nYour previous reply was invalid (' + first.reason + '). Reply with ONLY the JSON object.',
  }), includedFiles);
}

export function promptKey({ system, user }: { system: string; user: string }, provider: LlmProvider = 'anthropic', model?: string) {
  const hash = createHash('sha256');
  // Keep existing Anthropic recordings and stored prompt hashes readable.
  if (provider === 'groq') hash.update(JSON.stringify([provider, model]) + '\0');
  return hash.update(system + '\n' + user).digest('hex');
}

export function prepareReviewCandidates(commits: GitHubCommit[], shortlist: {
  commitSha: string; deterministicScore: number; nomination?: Nomination;
  evidence: ({ matchedRepoPath: string } | RiskEvidence)[];
}[]) {
  const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
  return shortlist.flatMap((suspect) => {
    const commit = bySha.get(suspect.commitSha);
    if (!commit) return [];
    const matched = new Set(suspect.evidence.flatMap(item => 'reason' in item ? item.files : [item.matchedRepoPath]));
    return [{
      ...commit, deterministicScore: suspect.deterministicScore, nomination: suspect.nomination,
      files: commit.files.map((file) => ({ ...file, matched: matched.has(file.filename) })),
    }];
  });
}
