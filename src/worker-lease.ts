import type { Pool } from 'pg';

type Stage = 'analysis' | 'ranking';
const leaseMs = 60_000;

export async function claimWork(db: Pool, stage: Stage) {
  const status = stage === 'analysis' ? 'analysis_status' : 'llm_status';
  const error = stage === 'analysis' ? 'analysis_error' : 'llm_error';
  const prerequisite = stage === 'ranking' ? "analysis_status = 'done'" : "llm_status <> 'running'";
  const result = await db.query<{ id: string; worker_token: string }>(
    `UPDATE incidents SET ${status} = 'running', ${error} = NULL, worker_token = gen_random_uuid(),
       worker_lease_until = now() + $1 * interval '1 millisecond'
     WHERE id = (
       SELECT id FROM incidents WHERE ${prerequisite} AND
         (${status} = 'pending' OR (${status} = 'running' AND
           (worker_lease_until IS NULL OR worker_lease_until <= now())))
       ORDER BY first_seen, id LIMIT 1 FOR UPDATE SKIP LOCKED
     ) RETURNING *`, [leaseMs],
  );
  return result.rows[0] ?? null;
}

// The token also fences final writes if a paused process resumes after another worker took over.
export async function whileClaimed<T>(db: Pool, token: string, id: string, work: () => Promise<T>) {
  let renewing: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (renewing) return;
    renewing = db.query(
      "UPDATE incidents SET worker_lease_until = now() + $3 * interval '1 millisecond' WHERE id = $1 AND worker_token = $2",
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
