import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import type { TestContext } from 'node:test';
import pg from 'pg';
import { rateLimitConfig } from '../../src/ratelimit/config.js';
import { createApp } from '../../src/app.js';
import { createKey, hashKey } from '../../src/keys.js';

export const unlimited = {...rateLimitConfig({}), ipPerMin: 0, authFailPerMin: 0,
  apiPerMin: 0, eventsPerMin: 0, eventsPerDay: 0};

export async function incidentFixture(t: TestContext, beforeMigration?: (name: string, db: pg.Pool) => Promise<void>,
  traffic: Parameters<typeof createApp>[2] = {limits: unlimited}) {
  const schema = 'incident_' + randomUUID().replaceAll('-', '');
  const connectionString = process.env.DATABASE_URL;
  const admin = new pg.Pool({ connectionString });
  const db = new pg.Pool({ connectionString, options: '-c search_path=' + schema + ',public' });
  t.after(async () => {
    try {
      await db.end();
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally {
      await admin.end();
    }
  });
  await admin.query('CREATE SCHEMA ' + schema);
  const directory = new URL('../../../db/', import.meta.url);
  for (const migration of (await readdir(directory)).sort()) {
    if (/^\d{3}_[\w-]+\.sql$/.test(migration)) {
      await beforeMigration?.(migration, db);
      await db.query(await readFile(new URL(migration, directory), 'utf8'));
    }
  }

  const server = createApp(db, undefined, traffic).listen(0, '127.0.0.1');
  t.after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = 'http://127.0.0.1:' + address.port;

  async function project(repo: string | null = 'owner/repo') {
    const key = createKey();
    await db.query('INSERT INTO projects (name, api_key_hash, github_repo) VALUES ($1, $2, $3)',
      ['Incident test', hashKey(key), repo]);
    return key;
  }

  function request(path: string, key: string, method = 'GET', body?: object) {
    return fetch(base + path, {
      method,
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  }

  async function detail(key: string, id: string) {
    const response = await request('/incidents/' + id, key);
    assert.equal(response.status, 200);
    return response.json();
  }

  return { db, base, project, request, detail };
}
