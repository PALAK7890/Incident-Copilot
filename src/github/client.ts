import { z } from 'zod';
import { GitHubError } from './error.js';
import type { CommitWindow, GitHubSource } from './types.js';

const summaries = z.array(z.object({ sha: z.string().min(1) }));

const detail = z.object({
  sha: z.string().min(1),
  files: z.array(z.object({ filename: z.string(), status: z.string(), patch: z.string().optional() })),
  commit: z.object({
    message: z.string(),
    author: z.object({ name: z.string().nullish() }).nullish(),
    committer: z.object({ date: z.iso.datetime({ offset: true }).nullish() }).nullish(),
  }),
  html_url: z.string().nullish(),
});

export class GitHubClient implements GitHubSource {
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
      return {
        data: schema.parse(await response.json()),
        hasNext: /;\s*rel="next"/.test(response.headers.get('link') ?? ''),
      };
    } catch (error) {
      throw error instanceof GitHubError ? error : new GitHubError('http_error');
    }
  }

  async listCommits(repo: string, { sha, since, until, perPage }: CommitWindow) {
    const query = new URLSearchParams({ since, until, per_page: String(perPage) });
    if (sha) query.set('sha', sha);
    return (await this.request(repo, '', summaries, query)).data;
  }

  async getCommit(repo: string, sha: string) {
    if (sha === '.' || sha === '..' || !sha) throw new GitHubError('http_error');
    const path = '/' + encodeURIComponent(sha);
    const query = new URLSearchParams({ per_page: '100' });
    let page = await this.request(repo, path, detail, query);
    const result = page.data;
    for (let number = 2; page.hasNext; number++) {
      query.set('page', String(number));
      page = await this.request(repo, path, detail, query);
      result.files.push(...page.data.files);
    }
    return {
      sha: result.sha,
      files: result.files,
      message: result.commit.message,
      author: result.commit.author?.name ?? null,
      committedAt: result.commit.committer?.date ?? null,
      htmlUrl: result.html_url ?? null,
    };
  }
}
