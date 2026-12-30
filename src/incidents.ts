import { countMinute } from './monitor.js';
import { createHash } from 'node:crypto';
import { inTransaction } from './db.js';
import { rateLimitConfig } from './ratelimit/config.js';
import type { Pool } from 'pg';
import { redactSecrets } from './redact.js';
import { fingerprint, parseStack } from './fingerprint.js';

export async function recordEvent(
  pool: Pool, projectId: string, message: string, stackTrace: string,
  metadata: { release?: string; environment?: string; service?:string; dependencies?:string[] } = {}, retained = rateLimitConfig().retained,
) {
  const frames = parseStack(stackTrace);
  const base = fingerprint(message, stackTrace, frames);
  const service=metadata.service?redactSecrets(metadata.service):null;
  const signature=service?createHash('sha256').update(JSON.stringify([base,service,metadata.environment??'default'])).digest('hex'):base;
  const storedFrames = frames.map((frame) => ({
    ...frame, file: redactSecrets(frame.file), functionName: redactSecrets(frame.functionName),
  }));
  const values = [redactSecrets(message), redactSecrets(stackTrace), JSON.stringify(storedFrames),
    metadata.release == null ? null : redactSecrets(metadata.release),
    metadata.environment == null ? null : redactSecrets(metadata.environment)];
  return inTransaction(pool, async client => {
    // The upsert holds the incident lock until the event write commits. A separate statement
    // then sees the most recent row even if this transaction waited for another writer.
    const {rows: [incident]} = await client.query<{id: string; event_count: number}>(
      `INSERT INTO incidents (project_id, fingerprint, message, first_seen, last_seen, event_count, service, dependencies, environment, release)
       VALUES ($1, $2, $3, statement_timestamp(), statement_timestamp(), 1,$4,$5,$6,$7)
       ON CONFLICT (project_id, fingerprint) WHERE status IN ('open','investigating') DO UPDATE SET
         first_seen = LEAST(incidents.first_seen, EXCLUDED.first_seen),
         last_seen = GREATEST(incidents.last_seen, EXCLUDED.last_seen),
         event_count = incidents.event_count + 1,dependencies=excluded.dependencies,environment=excluded.environment,release=excluded.release
       RETURNING id, event_count`, [projectId, signature, values[0],service,[...new Set(metadata.dependencies?.map(redactSecrets))],values[4],values[3]]);
    const {id: incidentId, event_count: eventCount} = incident!;
    await countMinute(client,projectId,incidentId,eventCount);
    const params = [...values, projectId, incidentId];
    if (eventCount > retained) {
      const updated = await client.query<{id: string}>(
        `UPDATE events SET message=$1, stack_trace=$2, frames=$3, release=$4, environment=$5, created_at=clock_timestamp()
         WHERE id=(SELECT id FROM events WHERE project_id=$6 AND incident_id=$7
                   ORDER BY created_at DESC, id DESC LIMIT 1)
         RETURNING id`, params);
      if (updated.rows[0]) return {eventId: updated.rows[0].id, incidentId, eventCount};
    }
    const inserted = await client.query<{id: string}>(
      `INSERT INTO events (message, stack_trace, frames, release, environment, project_id, incident_id, fingerprint)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [...params, signature]);
    return {eventId: inserted.rows[0]!.id, incidentId, eventCount};
  });
}
