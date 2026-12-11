import type { Pool } from 'pg';

export interface RetentionDeps {
  db: Pick<Pool, 'query'>;
  days: number;
  clock?: () => Date;
}

export async function pruneOnce({db, days, clock = () => new Date()}: RetentionDeps, {batchSize = 5000} = {}) {
  if (days === 0) return {eventsDeleted: 0, usageRowsDeleted: 0, more: false};
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize >= Number.MAX_SAFE_INTEGER)
    throw new RangeError('Invalid retention batch size');

  const at = clock();
  const cutoffSeconds = at.getTime() / 1000 - days * 86400;
  const result = await db.query<{eventsDeleted: number; usageRowsDeleted: number; more: boolean}>(
    `WITH candidates AS MATERIALIZED (
       SELECT old.id FROM incidents i CROSS JOIN LATERAL (
         SELECT id FROM events WHERE project_id=i.project_id AND incident_id=i.id
         ORDER BY created_at DESC, id DESC OFFSET 1
       ) old
       WHERE i.status='resolved' AND extract(epoch FROM i.resolved_at) < $1::numeric
       LIMIT $2
     ), removed_events AS (
       DELETE FROM events WHERE id IN (SELECT id FROM candidates LIMIT $3) RETURNING id
     ), removed_usage AS (
       DELETE FROM project_usage WHERE day < ($4::timestamptz AT TIME ZONE 'UTC')::date - 35 RETURNING day
     )
     SELECT (SELECT count(*)::int FROM removed_events) AS "eventsDeleted",
            (SELECT count(*)::int FROM removed_usage) AS "usageRowsDeleted",
            EXISTS (SELECT 1 FROM candidates OFFSET $3) AS more`,
    [cutoffSeconds, batchSize + 1, batchSize, at],
  );
  return result.rows[0]!;
}
