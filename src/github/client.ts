import { z } from 'zod';
import { GitHubError } from './error.js';
import type { CommitWindow } from './types.js';

const summaries = z.array(z.object({ sha: z.string().min(1) }));

export class GitHubClient {
  constructor(private readonly options: { token: string; fetch?: typeof fetch }) {}

  private async request<T>(repo: string, suffix: string, schema: z.ZodType<T>, query?: URLSearchParams) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ||
      repo.split('/').some((segment) => segment === '.' || segment === '..')) {
      throw new GitHubError('invalid_repo');
    }
    const url = new URL('https://api.github.com/repos/' + repo + '/commits' + suffix);
    if (query) url.search = query.toString();
    try {
      const response = await (this.options.fetch ?? fetch)(url, {
        headers: {
          Authorization: 'Bearer ' + this.options.token,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'incident-copilot',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw GitHubError.fromResponse(response);
      return schema.parse(await response.json());
    } catch (error) {
      throw error instanceof GitHubError ? error : new GitHubError('http_error');
    }
  }

  listCommits(repo: string, { sha, since, until, perPage }: CommitWindow) {
    const query = new URLSearchParams({ since, until, per_page: String(perPage) });
    if (sha) query.set('sha', sha);
    return this.request(repo, '', summaries, query);
  }
}
