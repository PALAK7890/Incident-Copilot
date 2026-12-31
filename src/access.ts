import express, { type Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { createKey, hashKey } from './keys.js';
import { inTransaction } from './db.js';
import { GitHubError } from './github/error.js';
import { createRateLimiter } from './ratelimit/bucket.js';
import { rateLimited } from './ratelimit/http.js';
import { redactSecrets } from './redact.js';

// Resolve the original grant on every request so revocation and expiry also end a login.
export async function authenticate(db: Pool, key: string) {
  const { rows } = await db.query(
    `WITH credential AS (
       SELECT $1::text AS digest, NULL::text AS actor
       UNION ALL SELECT credential_hash, 'GitHub ' || identity_id FROM github_accounts
       WHERE session_hash=$1 AND expires_at>now()
     )
     SELECT id,'admin' AS role,coalesce(actor,'Owner') AS actor FROM projects
       JOIN credential ON api_key_hash=digest
     UNION ALL SELECT project_id,role,coalesce(actor,name) FROM project_access
       JOIN credential ON key_hash=digest WHERE revoked_at IS NULL AND expires_at>now()`,
    [hashKey(key)],
  );
  return rows[0];
}

const signIn = z.strictObject({
  key: z
    .string()
    .regex(/^ic_[a-f0-9]{64}$/)
    .optional(),
});
const githubUser = z.object({ id: z.uuid(), app_metadata: z.object({ provider: z.literal('github') }) });

export function githubLogin(api: Router, db: Pool) {
  const attempts = createRateLimiter({ limit: 12, maxKeys: 10000, clock: Date.now });
  api.post('/auth/github', express.json({ limit: '1kb' }), async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const limit = attempts.take(req.ip ?? 'unknown');
    if (!limit.allowed) return rateLimited(res, 'auth', limit.retryAfterSec);
    const origin = process.env.NETLIFY_IDENTITY_ORIGIN;
    if (!origin || !/^https:\/\/[a-z0-9-]+\.netlify\.app$/.test(origin)) return void res.sendStatus(503);
    const input = signIn.safeParse(req.body);
    if (!input.success) return void res.sendStatus(400);
    const authorization = req.get('authorization');
    if (!authorization || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization))
      return void res.sendStatus(403);
    // Trust only the site's verified profile, never a decoded browser claim or email.
    let identity: string;
    try {
      const response = await fetch(origin + '/.netlify/identity/user', {
        headers: { authorization },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return void res.sendStatus(403);
      identity = githubUser.parse(await response.json()).id;
    } catch {
      return void res.sendStatus(403);
    }
    const { key } = input.data;
    const session = createKey();
    const {
      rows: [project],
    } = await db.query(
      `WITH credential AS (SELECT coalesce($2::text,
        (SELECT credential_hash FROM github_accounts WHERE identity_id=$1)) AS digest),
      valid AS (
        SELECT id,digest FROM projects JOIN credential ON api_key_hash=digest
        UNION ALL SELECT project_id,digest FROM project_access JOIN credential ON key_hash=digest
          WHERE role<>'ingest' AND revoked_at IS NULL AND expires_at>now()
      ), issued AS (
        INSERT INTO github_accounts(identity_id,credential_hash,session_hash,expires_at)
        SELECT $1,digest,$3,now()+interval '8 hours' FROM valid
        ON CONFLICT(identity_id) DO UPDATE SET credential_hash=excluded.credential_hash,
          session_hash=excluded.session_hash, expires_at=excluded.expires_at RETURNING credential_hash
      ) SELECT name FROM projects JOIN valid USING(id) JOIN issued ON credential_hash=digest`,
      [identity, key ? hashKey(key) : null, hashKey(session)],
    );
    if (!project) return void res.sendStatus(401);
    res.json({ apiKey: session, label: project.name });
  });
  api.post('/auth/logout', async (req, res) => {
    const token = req.get('authorization')?.match(/^Bearer (ic_[a-f0-9]{64})$/)?.[1];
    if (token)
      await db.query('UPDATE github_accounts SET session_hash=NULL WHERE session_hash=$1', [hashKey(token)]);
    res.json({ ok: true });
  });
}

export async function audit(db: PoolClient | Pool, project: string, actor: string, action: string) {
  await db.query('INSERT INTO access_audit(project_id,actor,action) VALUES ($1,$2,$3)', [
    project,
    actor,
    action,
  ]);
}

const grant = z.strictObject({
  name: z.string().trim().min(1).max(64),
  role: z.enum(['viewer', 'responder', 'ingest']),
  days: z.number().int().min(1).max(365),
});
const json = express.json({ limit: '8kb' });
export function accessRoutes(api: Router, db: Pool) {
  api.get('/access', async (_req, res) => {
    const { projectId, role, actor } = res.locals;
    const {
      rows: [project],
    } = await db.query('SELECT id,name,github_repo AS repository FROM projects WHERE id=$1', [projectId]);
    if (role !== 'admin') {
      res.json({ role, actor, ...project });
      return;
    }
    const keys = await db.query(
      `SELECT id,name,role,expires_at AS "expiresAt" FROM project_access
      WHERE project_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC`,
      [projectId],
    );
    const log = await db.query(
      `SELECT actor,action,created_at AS at FROM access_audit WHERE project_id=$1 ORDER BY id DESC LIMIT 20`,
      [projectId],
    );
    res.json({ role, actor, ...project, keys: keys.rows, audit: log.rows });
  });

  api.use('/access', (_req, res, next) => {
    if (res.locals.role !== 'admin') {
      res.sendStatus(403);
      return;
    }
    next();
  });
  api.post('/access/keys', json, async (req, res) => {
    const input = grant.safeParse(req.body);
    if (!input.success) {
      res.sendStatus(400);
      return;
    }
    const { projectId, actor } = res.locals;
    const { role, days } = input.data,
      name = redactSecrets(input.data.name),
      apiKey = createKey();
    const data = await inTransaction(db, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO project_access(project_id,name,role,key_hash,expires_at)
        VALUES ($1,$2,$3,$4,now()+$5*interval '1 day') RETURNING id,expires_at AS "expiresAt"`,
        [projectId, name, role, hashKey(apiKey), days],
      );
      await audit(c, projectId, actor, 'Issued ' + role + ' access to ' + name);
      return rows[0];
    });
    res.status(201).json({ ...data, apiKey });
  });
  api.post('/access/keys/:keyId/revoke', async (req, res) => {
    const { projectId, actor } = res.locals;
    if (!z.uuid().safeParse(req.params.keyId).success) {
      res.sendStatus(400);
      return;
    }
    const ok = await inTransaction(db, async (c) => {
      const { rows } = await c.query(
        `UPDATE project_access SET revoked_at=now()
        WHERE project_id=$1 AND id=$2 AND revoked_at IS NULL RETURNING name,role`,
        [projectId, req.params.keyId],
      );
      if (!rows[0]) return false;
      await audit(c, projectId, actor, 'Revoked ' + rows[0].role + ' access for ' + rows[0].name);
      return true;
    });
    if (!ok) {
      res.sendStatus(404);
      return;
    }
    res.json({ revoked: true });
  });
  api.post('/access/repository', json, async (req, res) => {
    const { projectId, actor } = res.locals;
    const repo = z
      .string()
      .max(145)
      .regex(/^[\w-]+\/[\w.-]+$/)
      .safeParse(req.body?.repository);
    if (!repo.success || /^\.{1,2}$/.test(repo.data.split('/')[1]!)) {
      res.sendStatus(400);
      return;
    }
    // A project cannot redirect the server's private GitHub credentials to another tenant's repo.
    if (process.env.GITHUB_TOKEN || process.env.GITHUB_ISSUES_TOKEN) {
      res.sendStatus(403);
      return;
    }
    try {
      const r = await fetch('https://api.github.com/repos/' + repo.data, {
        headers: { 'User-Agent': 'incident-copilot', Accept: 'application/vnd.github+json' },
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!r.ok) {
        const code = GitHubError.fromResponse(r).code;
        res.sendStatus(code === 'rate_limited' ? 429 : code === 'not_found' ? 404 : 502);
        return;
      }
      if (((await r.json()) as { private: boolean }).private !== false) {
        res.sendStatus(404);
        return;
      }
    } catch {
      res.sendStatus(502);
      return;
    }
    const linked = await inTransaction(db, async (c) => {
      const r = await c.query('UPDATE projects SET github_repo=$2 WHERE id=$1 AND github_repo IS NULL', [
        projectId,
        repo.data,
      ]);
      if (r.rowCount) await audit(c, projectId, actor, 'Connected public repository ' + repo.data);
      return !!r.rowCount;
    });
    if (!linked) {
      res.sendStatus(409);
      return;
    }
    res.json({ repository: repo.data });
  });
  api.get('/access/export', async (_req, res) => {
    const { projectId, actor } = res.locals;
    const data = await inTransaction(db, async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      const {
        rows: [project],
      } = await c.query('SELECT id,name,created_at FROM projects WHERE id=$1', [projectId]);
      const result: Record<string, unknown> = { version: 1, project };
      for (const table of ['incidents', 'events', 'suspects', 'postmortems', 'incident_minutes']) {
        const scope =
          table === 'incidents' || table === 'events'
            ? 'project_id=$1'
            : 'incident_id IN (SELECT id FROM incidents WHERE project_id=$1)';
        const records = await c.query(
          `SELECT to_jsonb(t) - ARRAY['worker_token','embed_worker_token','issue_lock_token'] AS item FROM ${table} t WHERE ${scope}`,
          [projectId],
        );
        result[table] = records.rows.map((r) => r.item);
      }
      await audit(c, projectId, actor, 'Exported incident history');
      return result;
    });
    res.attachment('incident-history.json').json(data);
  });
}
