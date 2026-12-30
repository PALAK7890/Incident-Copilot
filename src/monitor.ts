import express, { type Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { redactSecrets } from './redact.js';

export const serviceName = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/);
export async function countMinute(db: PoolClient, projectId: string, incidentId: string, count: number) {
  const {
    rows: [bucket],
  } = await db.query(
    `INSERT INTO incident_minutes(incident_id,minute)
    VALUES ($1,date_trunc('minute',clock_timestamp()))
    ON CONFLICT(incident_id,minute) DO UPDATE SET hits=incident_minutes.hits+1 RETURNING hits,minute`,
    [incidentId],
  );
  if (count === 1 || bucket.hits === 20) {
    const spike = count !== 1;
    await db.query(
      `INSERT INTO project_alerts(project_id,source,kind,detail)
      VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [
        projectId,
        spike ? incidentId + '/' + bucket.minute.toISOString() : incidentId,
        spike ? 'spike' : 'opened',
        spike ? '20 events in one UTC minute' : 'New incident',
      ],
    );
  }
}

// Only a server-configured destination may receive notifications. Never relay error text.
export async function dispatchAlerts(db: Pool, url = process.env.ALERT_WEBHOOK_URL, transport = fetch) {
  const project = process.env.ALERT_PROJECT_ID;
  if (!url || !project) return;
  const endpoint = new URL(url);
  const slack = endpoint.hostname === 'hooks.slack.com' && endpoint.pathname.startsWith('/services/');
  const discord = endpoint.hostname === 'discord.com' && endpoint.pathname.startsWith('/api/webhooks/');
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.port ||
    endpoint.username ||
    endpoint.password ||
    !(slack || discord)
  )
    return;
  const {
    rows: [alert],
  } = await db.query(
    `UPDATE project_alerts SET attempts=attempts+1,
    next_try=now()+interval '1 minute'*(1<<attempts) WHERE id=(
      SELECT id FROM project_alerts WHERE project_id=$1 AND delivered_at IS NULL AND attempts<5
        AND created_at>now()-interval '1 hour' AND next_try<=now()
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING id,kind,source`,
    [project],
  );
  if (!alert) return;
  const text =
    'Incident Copilot · ' +
    alert.kind +
    ' · ' +
    (alert.kind === 'offline' ? 'Check service heartbeat' : alert.source.split('/')[0]);
  const response = await transport(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(slack ? { text } : { content: text, allowed_mentions: { parse: [] } }),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (response.ok) await db.query('UPDATE project_alerts SET delivered_at=now() WHERE id=$1', [alert.id]);
}

export async function checkPulses(db: Pool) {
  await db.query(`INSERT INTO project_alerts(project_id,source,kind,detail)
    SELECT project_id,service||'/'||environment||'/'||extract(epoch from seen_at),'offline',service||' · '||environment||' missed its heartbeat'
    FROM service_pulses WHERE seen_at<now()-interval '3 minutes' AND seen_at>now()-interval '24 hours'
    ON CONFLICT DO NOTHING`);
  await db.query("DELETE FROM incident_minutes WHERE minute<now()-interval '24 hours'");
  await db.query("DELETE FROM project_alerts WHERE created_at<now()-interval '30 days'");
  await db.query('DELETE FROM copilot_usage WHERE day<current_date-35');
}
const pulse = z.object({
  service: serviceName,
  environment: serviceName.default('default'),
  release: z.string().max(100).optional(),
});
export function monitoring(api: Router, db: Pool) {
  // Invalidation only. The normal authenticated GET remains the source of truth.
  const streams = new Map<string, Set<() => void>>();
  function publish(project: string) {
    for (const write of streams.get(project) ?? []) write();
  }
  api.get('/stream', (req, res) => {
    const key = res.locals.projectId;
    const group = streams.get(key) ?? new Set();
    if (group.size >= 20) {
      res.sendStatus(429);
      return;
    }
    streams.set(key, group);
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.write(': ready\n\n');
    let last = 0;
    let pending: ReturnType<typeof setTimeout> | undefined;
    const send = () => {
      if (pending || res.destroyed || res.writableEnded) return;
      const wait = Math.max(0, 1000 - (Date.now() - last));
      if (wait || res.writableNeedDrain) {
        pending = setTimeout(() => {
          pending = undefined;
          send();
        }, wait || 1000);
        return;
      }
      res.write('data: refresh\n\n');
      last = Date.now();
    };
    group.add(send);
    const heartbeat = setInterval(() => res.write(': keepalive\n\n'), 15000);
    const end = setTimeout(() => res.end(), 60000);
    req.once('close', () => {
      clearTimeout(pending);
      clearTimeout(end);
      clearInterval(heartbeat);
      group.delete(send);
      if (!group.size) streams.delete(key);
    });
  });
  api.get('/monitor', async (_req, res) => {
    const args = [res.locals.projectId];
    const { rows: services } = await db.query(
      `SELECT service,environment,release,seen_at AS "seenAt",
      seen_at<now()-interval '3 minutes' AS offline FROM service_pulses WHERE project_id=$1 ORDER BY seen_at DESC LIMIT 100`,
      args,
    );
    const { rows: alerts } = await db.query(
      `SELECT id,detail,kind,created_at AS at,split_part(source,'/',1) AS target
      FROM project_alerts WHERE project_id=$1 ORDER BY created_at DESC LIMIT 25`,
      args,
    );
    const {
      rows: [rates],
    } = await db.query(
      `SELECT coalesce(sum(hits) FILTER (WHERE minute=date_trunc('minute',now())),0)::int AS current,
      coalesce(sum(hits) FILTER (WHERE minute<date_trunc('minute',now())),0)::int AS previous FROM incident_minutes m JOIN incidents i ON m.incident_id=i.id
      WHERE i.project_id=$1 AND m.minute>=date_trunc('minute',now())-interval '1 minute'`,
      args,
    );
    res.json({ services, alerts, rates });
  });
  return { publish };
}
export function pulseRoute(api: Router, db: Pool, publish: (project: string) => void) {
  api.post('/heartbeat', express.json({ limit: '4kb' }), async (req, res) => {
    const data = pulse.safeParse(req.body);
    if (!data.success) {
      res.sendStatus(400);
      return;
    }
    const { service, environment, release } = data.data;
    await db.query(
      `INSERT INTO service_pulses(project_id,service,environment,release) VALUES($1,$2,$3,$4)
      ON CONFLICT(project_id,service,environment) DO UPDATE SET seen_at=now(),release=excluded.release`,
      [
        res.locals.projectId,
        redactSecrets(service),
        redactSecrets(environment),
        release && redactSecrets(release),
      ],
    );
    publish(res.locals.projectId);
    res.json({ ok: true });
  });
}
