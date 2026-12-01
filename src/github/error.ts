type GitHubErrorCode = 'unauthorized' | 'not_found' | 'rate_limited' | 'http_error' | 'invalid_repo';

export class GitHubError extends Error {
  constructor(readonly code: GitHubErrorCode) {
    super(code);
    this.name = 'GitHubError';
  }

  static fromResponse(response: Response) {
    if (response.status === 401) return new GitHubError('unauthorized');
    if (response.status === 404) return new GitHubError('not_found');
    if (response.status === 429 || (response.status === 403 &&
      (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))) {
      return new GitHubError('rate_limited');
    }
    return new GitHubError('http_error');
  }
}
