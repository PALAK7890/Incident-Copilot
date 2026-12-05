import type { Pool } from 'pg';

type Stage = 'analysis' | 'ranking' | 'embedding';
const leaseMs = 60_000;

export async function claimWork(db: Pool, stage: Stage) {
  const prefix = { analysis: 'analysis', ranking: 'llm', embedding: 'embed' }[stage];
  const status = prefix + '_status', error = prefix + '_error';
  const lease = stage === 'embedding' ? 'embed_worker' : 'worker';
  const prerequisite = {
    analysis: "llm_status <> 'running'",
    ranking: "analysis_status = 'done' AND embed_status IN ('done','failed','skipped')",
    embedding: 'true',
  }[stage];
  const result = await db.query<{ id: string; worker_token: string }>(
    `UPDATE incidents SET ${status} = 'running', ${error} = NULL, ${lease}_token = gen_random_uuid(),
       ${lease}_lease_until = now() + $1 * interval '1 millisecond'
     WHERE id = (
       SELECT id FROM incidents WHERE ${prerequisite} AND
         (${status} = 'pending' OR (${status} = 'running' AND
           (${lease}_lease_until IS NULL OR ${lease}_lease_until <= now())))
       ORDER BY first_seen, id LIMIT 1 FOR UPDATE SKIP LOCKED
     ) RETURNING id, ${lease}_token AS worker_token`, [leaseMs],
  );
  return result.rows[0] ?? null;
}

// The token also fences final writes if a paused process resumes after another worker took over.
export async function whileClaimed<T>(db: Pool, token: string, id: string, work: () => Promise<T>, stage: Stage = 'analysis') {
  const lease = stage === 'embedding' ? 'embed_worker' : 'worker';
  let renewing: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (renewing) return;
    renewing = db.query(
      `UPDATE incidents SET ${lease}_lease_until = now() + $3 * interval '1 millisecond' WHERE id = $1 AND ${lease}_token = $2`,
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
