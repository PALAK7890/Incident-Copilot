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

function expectError(status: number, code: string, headers?: Record<string, string>) {
  const client = new GitHubClient({
    token: 'fake-token',
    fetch: async () => new Response('sensitive error body', { status, headers }),
  });
  return assert.rejects(client.listCommits(repo, window),
    (error) => error instanceof GitHubError && error.code === code && error.message === code);
}

test('22: maps unauthorized and missing responses to safe codes', async () => {
  await expectError(401, 'unauthorized');
  await expectError(404, 'not_found');
});

test('23: recognizes primary and secondary rate limits', async () => {
  await expectError(403, 'rate_limited', { 'x-ratelimit-remaining': '0' });
  await expectError(403, 'rate_limited', { 'retry-after': '3' });
  await expectError(429, 'rate_limited');
  await expectError(403, 'http_error');
  await expectError(500, 'http_error');
});

test('24: validates repositories before calling fetch', async () => {
  let called = false;
  const client = new GitHubClient({
    token: 'fake-token',
    fetch: async () => { called = true; return Response.json([]); },
  });
  for (const name of ['owner/repo/commits', 'https://owner/repo', 'owner/..']) {
    await assert.rejects(client.listCommits(name, window), { code: 'invalid_repo' });
  }
  assert.equal(called, false);
});

test('collects later pages of changed files on the same commit endpoint', async () => {
  const pages: string[] = [];
  const client = new GitHubClient({ token: 'fixture', fetch: async (input) => {
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, 'https://api.github.com/repos/owner/repo/commits/abc');
    const page = url.searchParams.get('page') ?? '1';
    pages.push(page);
    return Response.json({
      sha: 'abc', commit: { message: 'Paged change' },
      files: [{ filename: 'src/file-' + page + '.ts', status: 'modified' }],
    }, { headers: page === '1' ? { link: '<https://api.github.com/repos/owner/repo/commits/abc?page=2>; rel="next"' } : {} });
  } });
  const commit = await client.getCommit(repo, 'abc');
  assert.deepEqual(pages, ['1', '2']);
  assert.deepEqual(commit.files.map(({ filename }) => filename), ['src/file-1.ts', 'src/file-2.ts']);
});
