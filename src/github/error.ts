type GitHubErrorCode = 'unauthorized' | 'not_found' | 'rate_limited' | 'http_error' | 'invalid_repo' | 'forbidden' | 'invalid_request';

export class GitHubError extends Error {
  constructor(readonly code: GitHubErrorCode) {
    super(code);
    this.name = 'GitHubError';
  }

  static fromResponse(response: Response, issue = false) {
    if (response.status === 401) return new GitHubError('unauthorized');
    if (response.status === 404) return new GitHubError('not_found');
    if (response.status === 429 || (response.status === 403 &&
      (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))) {
      return new GitHubError('rate_limited');
    }
    if (issue && [403,410].includes(response.status)) return new GitHubError('forbidden');
    if (issue && response.status === 422) return new GitHubError('invalid_request');
    return new GitHubError('http_error');
  }
}
