import type { Pool } from 'pg';

type Stage = 'analysis' | 'ranking' | 'embedding' | 'postmortem';
const leaseMs = 60_000;

export async function claimWork(db: Pool, stage: Stage, at?: Date, requestedId?: string) {
  const prefix = { analysis: 'analysis', ranking: 'llm', embedding: 'embed', postmortem: '' }[stage];
  const status = prefix ? prefix + '_status' : 'status', error = prefix ? prefix + '_error' : 'error';
  const postmortem = stage === 'postmortem';
  const table = postmortem ? 'postmortems' : 'incidents', id = postmortem ? 'incident_id' : 'id';
  const lease = stage === 'embedding' ? 'embed_worker' : 'worker';
  const prerequisite = {
    analysis: "llm_status <> 'running'",
    ranking: "analysis_status = 'done' AND embed_status IN ('done','failed','skipped')",
    embedding: 'true', postmortem: 'NOT edited',
  }[stage];
  const result = await db.query<{ id: string; worker_token: string }>(
    `UPDATE ${table} SET ${status} = 'running', ${error} = NULL, ${postmortem ? 'updated_at=now(),' : ''} ${lease}_token = gen_random_uuid(),
       ${lease}_lease_until = coalesce($2::timestamptz, now()) + $1 * interval '1 millisecond'
     WHERE ${id} = (
       SELECT ${id} FROM ${table} WHERE ${prerequisite} AND ($3::uuid IS NULL OR ${id}=$3) AND
         (${status} = 'pending' OR (${status} = 'running' AND
           (${lease}_lease_until IS NULL OR ${lease}_lease_until <= coalesce($2::timestamptz, now()))))
       ORDER BY ${postmortem ? 'created_at' : 'first_seen'}, ${id} LIMIT 1 FOR UPDATE SKIP LOCKED
     ) RETURNING ${id} AS id, ${lease}_token AS worker_token`, [leaseMs, at, requestedId],
  );
  return result.rows[0] ?? null;
}

// The token also fences final writes if a paused process resumes after another worker took over.
export async function whileClaimed<T>(db: Pool, token: string, id: string, work: () => Promise<T>, stage: Stage = 'analysis') {
  const lease = stage === 'embedding' ? 'embed_worker' : 'worker';
  const table = stage === 'postmortem' ? 'postmortems' : 'incidents';
  const key = stage === 'postmortem' ? 'incident_id' : 'id';
  let renewing: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (renewing) return;
    renewing = db.query(
      `UPDATE ${table} SET ${lease}_lease_until = now() + $3 * interval '1 millisecond' WHERE ${key} = $1 AND ${lease}_token = $2`,
      [id, token, leaseMs],
    ).then(() => {}).catch(() => console.error('Could not renew incident work lease'))
      .finally(() => { renewing = undefined; });
  }, leaseMs / 3);
  try {
    return await work();
  } finally {
    clearInterval(timer);
    await renewing;
  }
}
