import type { Pool } from 'pg';
import { fingerprint, parseStack } from './fingerprint.js';

export async function recordEvent(
  pool: Pool, projectId: string, message: string, stackTrace: string,
  metadata: { release?: string; environment?: string } = {},
) {
  const frames = parseStack(stackTrace);
  const signature = fingerprint(message, stackTrace, frames);
  const result = await pool.query(
    `WITH incident AS (
       INSERT INTO incidents (project_id, fingerprint, message, first_seen, last_seen, event_count)
       VALUES ($1, $2, $3, statement_timestamp(), statement_timestamp(), 1)
       ON CONFLICT (project_id, fingerprint) WHERE status = 'open'
       DO UPDATE SET
         first_seen = LEAST(incidents.first_seen, EXCLUDED.first_seen),
         last_seen = GREATEST(incidents.last_seen, EXCLUDED.last_seen),
         event_count = incidents.event_count + 1
       RETURNING id, event_count
     ), event AS (
       INSERT INTO events (project_id, incident_id, fingerprint, message, stack_trace, frames, release, environment)
       SELECT $1, id, $2, $3, $4, $5, $6, $7 FROM incident
       RETURNING id
     )
     SELECT event.id AS "eventId", incident.id AS "incidentId",
            incident.event_count AS "eventCount"
     FROM event CROSS JOIN incident`,
    [projectId, signature, message, stackTrace, JSON.stringify(frames), metadata.release ?? null, metadata.environment ?? null],
  );
  return result.rows[0];
}
