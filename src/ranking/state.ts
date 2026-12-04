import { claimWork } from '../worker-lease.js';
import type { Pool, PoolClient } from 'pg';

export async function claimNextForRanking(db: Pool) {
  return claimWork(db, 'ranking');
}

export async function finishWithoutRanking(db: Pool | PoolClient, incidentId: string, status: 'skipped' | 'failed', code?: string, token?: string) {
  await db.query(
    'UPDATE incidents SET llm_status = $2, llm_error = $3, worker_token = NULL, worker_lease_until = NULL ' +
    'WHERE id = $1 AND worker_token IS NOT DISTINCT FROM $4::uuid',
    [incidentId, status, code ?? null, token],
  );
}
