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

  private async request<T>(repo: string, path: string, schema: z.ZodType<T>, query?: URLSearchParams, issue?: {title: string; body: string}) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ||
      repo.split('/').some((segment) => segment === '.' || segment === '..')) {
      throw new GitHubError('invalid_repo');
    }
    if (issue && issue.body.length > 65000) throw new GitHubError('invalid_request');
    const url = new URL('https://api.github.com/repos/' + repo + path);
    if (query) url.search = query.toString();
    try {
      const response = await (this.options.fetch ?? fetch)(url, {
        ...(issue && {method: 'POST', body: JSON.stringify(issue)}),
        headers: {
          ...(issue && {'Content-Type': 'application/json'}),
          ...(this.options.token && { Authorization: 'Bearer ' + this.options.token }),
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'incident-copilot',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw GitHubError.fromResponse(response, !!issue);
      return {
        data: schema.parse(await response.json()),
        hasNext: /;\s*rel="next"/.test(response.headers.get('link') ?? ''),
      };
    } catch (error) {
      throw error instanceof GitHubError ? error : new GitHubError('http_error');
    }
  }

  async createIssue(repo: string, {title, body}: {title: string; body: string}) {
    const schema = z.object({number: z.number().int().positive(), html_url: z.string()});
    const {data} = await this.request(repo, '/issues', schema, undefined, {title: title.slice(0,256), body});
    if (data.html_url.toLowerCase() !== ('https://github.com/' + repo + '/issues/' + data.number).toLowerCase())
      throw new GitHubError('http_error');
    return {number: data.number, htmlUrl: data.html_url};
  }

  async listCommits(repo: string, { sha, since, until, perPage }: CommitWindow) {
    const query = new URLSearchParams({ since, until, per_page: String(perPage) });
    if (sha) query.set('sha', sha);
    return (await this.request(repo, '/commits', summaries, query)).data;
  }

  async getCommit(repo: string, sha: string) {
    if (sha === '.' || sha === '..' || !sha) throw new GitHubError('http_error');
    const path = '/commits/' + encodeURIComponent(sha);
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
