import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { analysisConfig } from '../src/analysis/config.js';
import { runAnalysisOnce } from '../src/analysis/worker.js';
import { GitHubError } from '../src/github/error.js';
import type { GitHubCommit, GitHubSource } from '../src/github/types.js';
import { createKey, hashKey } from '../src/keys.js';

const config = analysisConfig({ ANALYSIS_POLL_MS: '0' });
const token = 'test-secret-never-persist';
const candidate = (sha: string, filename = 'src/payment.ts', patch?: string): GitHubCommit => ({
  sha, files: [{ filename, status: 'modified', patch }], message: 'Update payments',
  author: 'Ada', committedAt: '2026-01-01T00:00:00Z', htmlUrl: 'https://github.com/owner/repo/commit/' + sha,
});
const candidates = (commits: GitHubCommit[]): GitHubSource => ({
  async listCommits() { return commits; },
  async getCommit(_repo, sha) { return commits.find((commit) => commit.sha === sha)!; },
});

test('incident analysis with PostgreSQL and a fake GitHub client', {
  skip: !process.env.DATABASE_URL && 'Set DATABASE_URL and run the migration to test analysis',
}, async (t) => {
  const schema = 'analysis_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: '-c search_path=' + schema + ',public' });
  t.after(async () => {
    try {
      await db.end();
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally {
      await admin.end();
    }
  });
  await admin.query('CREATE SCHEMA ' + schema);
  for (const file of ['001_initial.sql', '002_analysis.sql', '003_llm_ranking.sql']) {
    await db.query(await readFile(new URL('../../db/' + file, import.meta.url), 'utf8'));
  }

  const server = createApp(db).listen(0, '127.0.0.1');
  t.after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;

  async function project(repo: string | null = 'owner/repo') {
    const key = createKey();
    await db.query('INSERT INTO projects (name, api_key_hash, github_repo) VALUES ($1, $2, $3)',
      ['Analysis test', hashKey(key), repo]);
    return key;
  }

  function request(path: string, key: string, method = 'GET', body?: object) {
    return fetch(base + path, {
      method,
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  }

  async function ingest(key: string, metadata = {}) {
    const result = await request('/events', key, 'POST', {
      message: 'Payment failed',
      stackTrace: 'Error: Payment failed\n at pay (/release/dist/payment.js:42:7)',
      ...metadata,
    });
    assert.equal(result.status, 201);
    return (await result.json()).incidentId as string;
  }

  async function detail(key: string, id: string) {
    const response = await request('/incidents/' + id, key);
    assert.equal(response.status, 200);
    return response.json();
  }

  const analyze = (github: GitHubSource) => runAnalysisOnce({ db, github, config });

  await t.test('25: ranks commits, uses the latest release, and stores ordered API evidence', async () => {
    const key = await project();
    const id = await ingest(key);
    assert.equal(await ingest(key, { release: 'deploy-123' }), id);
    const firstSeen = (await detail(key, id)).firstSeen;
    const github = candidates([
      candidate('file-only'),
      candidate('line-match', 'service/src/payment.ts', '@@ -41 +42 @@'),
    ]);
    const list = github.listCommits;
    github.listCommits = async (repo, window) => {
      assert.equal(repo, 'owner/repo');
      assert.deepEqual(window, {
        sha: 'deploy-123', until: firstSeen, perPage: 30,
        since: new Date(Date.parse(firstSeen) - 7 * 86_400_000).toISOString(),
      });
      return list(repo, window);
    };
    assert.equal(await analyze(github), id);
    const result = await detail(key, id);
    assert.equal(result.analysisStatus, 'done');
    assert.equal(result.analysisError, null);
    assert.ok(result.analyzedAt);
    assert.deepEqual(result.suspects.map((entry: { rank: number; commitSha: string; score: number }) =>
      [entry.rank, entry.commitSha, entry.score]), [[1, 'line-match', 1], [2, 'file-only', 0.4]]);
    assert.deepEqual(result.suspects[0].evidence, [{
      frameIndex: 0, function: 'pay', file: 'dist/payment.js', line: 42,
      matchedRepoPath: 'service/src/payment.ts', fileMatched: true, lineMatched: true,
    }]);
  });

  await t.test('26: reanalysis replaces existing suspects without creating duplicates', async () => {
    const key = await project();
    const id = await ingest(key);
    await analyze(candidates([candidate('keep'), candidate('remove')]));
    assert.equal((await detail(key, id)).suspects.length, 2);
    assert.equal((await request('/incidents/' + id + '/analyze', key, 'POST')).status, 202);
    await analyze(candidates([candidate('keep'), candidate('new', 'src/payment.ts', '@@ -42 +42 @@')]));
    assert.deepEqual((await detail(key, id)).suspects.map((entry: { commitSha: string }) => entry.commitSha),
      ['new', 'keep']);
  });

  await t.test('27: marks an incident without a configured repository failed', async () => {
    const key = await project(null);
    const id = await ingest(key);
    const github = candidates([]);
    github.listCommits = async () => { assert.fail('Unexpected GitHub request'); };
    assert.equal(await analyze(github), id);
    const result = await detail(key, id);
    assert.equal(result.analysisStatus, 'failed');
    assert.equal(result.analysisError, 'no_github_repo');
  });

  await t.test('28: stores only the safe GitHub rate-limit code', async () => {
    const key = await project();
    const id = await ingest(key);
    const github = candidates([candidate('failure')]);
    github.getCommit = async () => {
      const error = new GitHubError('rate_limited');
      error.message = token;
      throw error;
    };
    assert.equal(await analyze(github), id);
    const result = await detail(key, id);
    assert.equal(result.analysisStatus, 'failed');
    assert.equal(result.analysisError, 'rate_limited');
    assert.equal(JSON.stringify(result).includes(token), false);
  });

  await t.test('29: completes analysis with no suspects for unrelated or missing commits', async () => {
    const key = await project();
    const id = await ingest(key);
    const github = candidates([candidate('unrelated', 'src/other.ts'), candidate('missing')]);
    const get = github.getCommit;
    github.getCommit = async (repo, sha) => {
      if (sha === 'missing') throw new GitHubError('not_found');
      return get(repo, sha);
    };
    assert.equal(await analyze(github), id);
    const result = await detail(key, id);
    assert.equal(result.analysisStatus, 'done');
    assert.deepEqual(result.suspects, []);
  });

  await t.test('30: simultaneous workers claim the sole pending incident once', async () => {
    const key = await project();
    const id = await ingest(key);
    const github = candidates([]);
    let visits = 0;
    github.listCommits = async () => { visits++; return []; };
    const processed = await Promise.all([analyze(github), analyze(github)]);
    assert.equal(processed.filter((entry) => entry === id).length, 1);
    assert.equal(processed.filter((entry) => entry === null).length, 1);
    assert.equal(visits, 1);
  });

  await t.test('31: trigger respects project isolation, running locks, and retry status', async () => {
    const key = await project();
    const other = await project();
    const id = await ingest(key);
    const path = '/incidents/' + id + '/analyze';
    await analyze(candidates([]));
    assert.equal((await request(path, other, 'POST')).status, 404);
    const queued = await request(path, key, 'POST');
    assert.equal(queued.status, 202);
    assert.deepEqual(await queued.json(), { incidentId: id, analysisStatus: 'pending' });
    assert.equal((await detail(key, id)).analysisStatus, 'pending');
    await db.query("UPDATE incidents SET analysis_status = 'running' WHERE id = $1", [id]);
    assert.equal((await request(path, key, 'POST')).status, 409);
    await db.query("UPDATE incidents SET analysis_status = 'failed' WHERE id = $1", [id]);
    assert.equal((await request(path, key, 'POST')).status, 202);
    await analyze(candidates([]));
  });

  await t.test('32: optional metadata persists and stays nullable for older clients', async () => {
    const key = await project();
    const id = await ingest(key, { release: 'v2.0', environment: 'production' });
    assert.equal(await ingest(key), id);
    const rows = await db.query(
      'SELECT release, environment FROM events WHERE incident_id = $1 ORDER BY created_at, id', [id],
    );
    assert.deepEqual(rows.rows, [
      { release: 'v2.0', environment: 'production' }, { release: null, environment: null },
    ]);
    const invalid = await request('/events', key, 'POST', {
      message: 'Payment failed', release: 'r'.repeat(101), environment: 'e'.repeat(51),
    });
    assert.equal(invalid.status, 400);
    await invalid.json();
  });
});
