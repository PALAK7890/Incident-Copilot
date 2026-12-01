import assert from 'node:assert/strict';
import test from 'node:test';
import { GitHubClient } from '../src/github/client.js';
import { GitHubError } from '../src/github/error.js';

const window = {
  since: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', perPage: 30, sha: 'release/v1',
};
const repo = 'owner/repo';

test('21: sends versioned authenticated requests and normalizes commit details', async () => {
  const client = new GitHubClient({
    token: 'fake-token',
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('authorization'), 'Bearer fake-token');
      assert.equal(headers.get('accept'), 'application/vnd.github+json');
      assert.equal(headers.get('x-github-api-version'), '2022-11-28');
      assert.equal(headers.get('user-agent'), 'incident-copilot');
      assert.equal(url.origin, 'https://api.github.com');
      if (url.pathname.endsWith('/abc')) {
        assert.equal(url.pathname, '/repos/owner/repo/commits/abc');
        return Response.json({
          sha: 'abc', files: [{ filename: 'src/a.ts', status: 'modified' }],
          commit: { message: 'Improve checkout', author: { name: 'Ada' }, committer: { date: window.since } },
          html_url: 'https://github.com/owner/repo/commit/abc',
        });
      }
      assert.equal(url.pathname, '/repos/owner/repo/commits');
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        since: window.since, until: window.until, per_page: '30', sha: 'release/v1',
      });
      return Response.json([{ sha: 'abc' }]);
    },
  });
  assert.deepEqual(await client.listCommits(repo, window), [{ sha: 'abc' }]);
  assert.deepEqual(await client.getCommit(repo, 'abc'), {
    sha: 'abc', files: [{ filename: 'src/a.ts', status: 'modified' }], message: 'Improve checkout',
    author: 'Ada', committedAt: window.since, htmlUrl: 'https://github.com/owner/repo/commit/abc',
  });
});
