import express, { type ErrorRequestHandler } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { recordEvent } from './incidents.js';
import { queueIncidentAnalysis } from './analysis/state.js';
import { authenticate, accessRoutes, githubLogin } from './access.js';
import { monitoring, pulseRoute, serviceName } from './monitor.js';
import { copilotRoutes } from './copilot.js';
import type { LlmClient } from './llm/client.js';
import { registerPostmortemRoutes } from './postmortem/routes.js';
import type { IssueWriter } from './postmortem/issues.js';
import { requestLogger, type RequestLogOptions } from './logging/request.js';
import { cors } from './cors.js';
import { createTrafficLimits } from './ratelimit/traffic.js';
import { normalizeIp, secondsUntilNextUtcMidnight } from './ratelimit/address.js';
import { rateLimitConfig } from './ratelimit/config.js';
import { rateLimited } from './ratelimit/http.js';
import { reserveDailyEvent } from './ratelimit/usage.js';

import { redactSecrets } from './redact.js';
import { findSimilar } from './memory/search.js';
import { memoryConfig } from './memory/config.js';

const resolution = z.strictObject({
  note: z.string().max(1000).optional(),
  fixCommitSha: z.string().regex(/^[0-9a-f]{7,40}$/i).optional(),
});

const eventBody = z.object({
  message: z.string().trim().min(1).max(4096),
  stackTrace: z.string().max(32_768).default(''),
  release: z.string().max(100).optional(),
  environment: z.string().max(50).optional(),
  service: serviceName.optional(), dependencies: z.array(serviceName).max(12).optional(),
});

const listQuery = z.object({
  status: z.enum(['open', 'investigating', 'resolved']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

const incidentFields = `id, fingerprint, message, status,
  first_seen AS "firstSeen", last_seen AS "lastSeen", event_count AS "eventCount"`;

interface TrafficOptions {
  llm?: LlmClient|null;
  issues?: IssueWriter;
  logging?: RequestLogOptions;
  limits?: ReturnType<typeof rateLimitConfig>;
  clock?: () => number;
  corsOrigins?: string;
  buckets?: ReturnType<typeof createTrafficLimits>;
}

export function createApp(pool: Pool, memory = memoryConfig(),
  {issues, llm, logging, limits = rateLimitConfig(), clock = Date.now, corsOrigins, buckets = createTrafficLimits(limits, clock)}: TrafficOptions = {}) {
  const {ipFlood, authFailures, projectApi, projectEvents} = buckets;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', limits.trustProxy);
  const logger = requestLogger(logging);
  app.use(logger.middleware);
  app.use(cors(corsOrigins));

  app.get('/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  api.use(async (req, res, next) => {
    const ip = normalizeIp(req.ip);
    const flood = ipFlood.take(ip);
    if (!flood.allowed) return rateLimited(res, 'ip', flood.retryAfterSec);
    next();
  });
  githubLogin(api,pool);
  api.use(async (req,res,next)=>{
    const ip=normalizeIp(req.ip);
    const auth = authFailures.peek(ip);
    if (!auth.allowed) return rateLimited(res, 'auth', auth.retryAfterSec);

    const key = /^Bearer (ic_[0-9a-f]{64})$/i.exec(req.get('authorization') ?? '')?.[1];
    const project = key && await authenticate(pool,key);
    res.set('Cache-Control','private, no-store');
    if (!project) {
      const failure = authFailures.take(ip);
      if (!failure.allowed) return rateLimited(res, 'auth', failure.retryAfterSec);
      res.set('WWW-Authenticate', 'Bearer').status(401).json({ error: 'Invalid project API key' });
      return;
    }
    res.locals.projectId = project.id;
    res.locals.role=project.role;
    res.locals.actor=project.actor;
    const route=req.path.toLowerCase().replace(/\/+$/,'');
    const receiving=req.method==='POST' && ['/events','/heartbeat'].includes(route);
    if ((project.role==='ingest' && !receiving) ||
        (project.role==='viewer' && req.method!=='GET') ||
        (project.role==='responder' && (receiving || route.endsWith('/issues')))) {
      res.status(403).json({error:'Insufficient project access'});return;
    }
    next();
  });

  api.post('/events', (_req, res, next) => {
    const result = projectEvents.take(res.locals.projectId);
    if (!result.allowed) return rateLimited(res, 'project', result.retryAfterSec);
    next();
  }, express.json({ limit: '256kb' }), async (req, res) => {
    const parsed = eventBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid event', details: parsed.error.flatten().fieldErrors });
      return;
    }
    const now = clock();
    if (!await reserveDailyEvent(pool, res.locals.projectId, limits.eventsPerDay, now)) {
      return rateLimited(res, 'daily', secondsUntilNextUtcMidnight(now));
    }
    const { message, stackTrace, ...metadata } = parsed.data;
    const event=await recordEvent(pool, res.locals.projectId, message, stackTrace, metadata, limits.retained);
    monitor.publish(res.locals.projectId);
    res.status(201).json(event);
  });

  api.use((_req, res, next) => {
    const result = projectApi.take(res.locals.projectId);
    if (!result.allowed) return rateLimited(res, 'project', result.retryAfterSec);
    next();
  });

  const monitor=monitoring(api,pool);
  pulseRoute(api,pool,monitor.publish);
  accessRoutes(api,pool);
  api.get('/incidents', async (req, res) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid incident filters' });
      return;
    }
    const { status, limit, offset } = parsed.data;
    const result = await pool.query(
      `SELECT ${incidentFields},service,dependencies,environment,release,resolved_at AS "resolvedAt",
        (SELECT coalesce(json_agg(json_build_object('at',minute,'count',hits) ORDER BY minute),'[]')
          FROM incident_minutes WHERE incident_id=incidents.id AND minute>=now()-interval '1 hour') AS samples
       FROM incidents
       WHERE project_id = $1 AND ($2::text IS NULL OR status = $2)
       ORDER BY last_seen DESC, id DESC LIMIT $3 OFFSET $4`,
      [res.locals.projectId, status ?? null, limit, offset],
    );
    res.json({ incidents: result.rows });
  });

  api.param('id', (_req, res, next, id: string) => {
    if (!z.uuid().safeParse(id).success) {
      res.status(400).json({ error: 'Invalid incident ID' });
      return;
    }
    next();
  });

  copilotRoutes(api,pool,llm);
  registerPostmortemRoutes(api, pool, issues);
  api.get('/incidents/:id', async (req, res) => {
    const result = await pool.query(
      `SELECT ${incidentFields}, fix_proposal AS "fixProposal", (SELECT status FROM postmortems WHERE incident_id=incidents.id) AS "postmortemStatus",
       (SELECT github_repo FROM projects WHERE projects.id=incidents.project_id) AS "githubRepo", analysis_status AS "analysisStatus",
       analysis_error AS "analysisError", analyzed_at AS "analyzedAt",
       llm_status AS "llmStatus", llm_error AS "llmError", llm_summary AS "llmSummary",
       llm_root_cause AS "llmRootCause", ranked_at AS "rankedAt",
       embed_status AS "embeddingStatus", embed_error AS "embeddingError",
       resolution_note AS "resolutionNote", fix_commit_sha AS "fixCommitSha", resolved_at AS "resolvedAt",
       COALESCE((
         SELECT json_agg(json_build_object(
           'rank', rank, 'commitSha', commit_sha, 'score', score, 'message', message,
           'author', author, 'committedAt', committed_at, 'htmlUrl', html_url, 'evidence', evidence, 'nomination', nomination,
           'deterministicScore', score, 'llmConfidence', llm_confidence, 'finalScore', final_score,
           'llmReasoning', llm_reasoning, 'citations', llm_citations
         ) ORDER BY rank)
         FROM suspects WHERE incident_id = incidents.id
       ), '[]'::json) AS suspects, (
         SELECT json_build_object('id', id, 'message', message, 'stackTrace', stack_trace,
                                  'frames', frames, 'createdAt', created_at,
                                  'release', release, 'environment', environment)
         FROM events WHERE project_id = $1 AND incident_id = $2
         ORDER BY created_at DESC, id DESC LIMIT 1
       ) AS "latestEvent"
       FROM incidents WHERE project_id = $1 AND id = $2`,
      [res.locals.projectId, req.params.id],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }
    const matches = await findSimilar(req.params.id, res.locals.projectId, { db: pool, ...memory });
    res.json({ ...result.rows[0], ...matches });
  });

  api.post('/incidents/:id/analyze', async (req, res) => {
    const incidentId = req.params.id;
    const status = await queueIncidentAnalysis(pool, res.locals.projectId, incidentId);
    if (status === null) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }
    if (status === 'running') {
      res.status(409).json({ error: 'Incident analysis is already running' });
      return;
    }
    res.status(202).json({ incidentId, analysisStatus: status });
  });

  api.post('/incidents/:id/resolve', express.json({ limit: '32kb' }), async (req, res) => {
    const hasBody = Number(req.get('content-length')) > 0 || req.get('transfer-encoding') !== undefined;
    const body = resolution.safeParse(req.body === undefined && !hasBody ? {} : req.body);
    if (!body.success) {
      res.status(400).json({ error: 'Invalid resolution details' });
      return;
    }
    const result = await pool.query(
      `UPDATE incidents SET status = 'resolved', resolved_at = now(),
         resolution_note = coalesce($3, resolution_note), fix_commit_sha = coalesce($4, fix_commit_sha)
       WHERE project_id = $1 AND id = $2 RETURNING ${incidentFields}`,
      [res.locals.projectId, req.params.id, body.data.note == null ? null : redactSecrets(body.data.note),
        body.data.fixCommitSha?.toLowerCase()],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: 'Incident not found' });
      return;
    }
    monitor.publish(res.locals.projectId);
    res.json(result.rows[0]);
  });

  app.use(api);

  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) {
      logger.unhandled(error, res);
      res.destroy();
      return;
    }
    if (error.status === 413) {
      res.status(413).json({ error: 'Event body too large' });
      return;
    }
    if (error.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Malformed JSON' });
      return;
    }
    if (error.status === 415) {
      res.status(415).json({ error: 'Unsupported request encoding' });
      return;
    }
    logger.unhandled(error, res);
    res.status(500).json({ error: 'Internal server error' });
  };
  app.use(handleError);
  return app;
}
