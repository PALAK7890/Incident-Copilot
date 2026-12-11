import { setImmediate as yieldToWorker } from 'node:timers/promises';
import type { Pool } from 'pg';
import { pruneOnce } from './prune.js';

const periodMs = 6 * 60 * 60 * 1000;
const maxBatches = 20;
const lockNamespace = 683912341;

interface RetentionSchedule {
  db: Pool;
  days: number;
  clock?: () => Date;
}

export async function runRetentionPass({db, days, clock = () => new Date()}: RetentionSchedule,
  {batchSize = 5000, yieldBatch = () => yieldToWorker()}: {batchSize?: number; yieldBatch?: () => Promise<void>} = {}) {
  if (days === 0) return null;
  const at = clock(), client = await db.connect();
  let heldKey: number | undefined, discard = false;
  try {
    // Pin this connection through all batches. Distinct installations may use different schemas.
    const {rows: [lock]} = await client.query<{key: number; acquired: boolean}>(
      "SELECT key, pg_try_advisory_lock($1,key) AS acquired FROM (SELECT 'retention_schedule'::regclass::int AS key) s",
      [lockNamespace],
    );
    if (!lock?.acquired) return null;
    heldKey = lock.key;
    const reservation = await client.query(
      `INSERT INTO retention_schedule (singleton,last_started_at) VALUES (true,$1)
       ON CONFLICT (singleton) DO UPDATE SET last_started_at=excluded.last_started_at
       WHERE retention_schedule.last_started_at <= excluded.last_started_at - interval '6 hours'`, [at]);
    if (!reservation.rowCount) return null;

    const totals = {eventsDeleted: 0, usageRowsDeleted: 0, more: false};
    for (let n = 0; n < maxBatches; n++) {
      const batch = await pruneOnce({db: client, days, clock: () => at}, {batchSize});
      totals.eventsDeleted += batch.eventsDeleted;
      totals.usageRowsDeleted += batch.usageRowsDeleted;
      totals.more = batch.more;
      if (!batch.more) break;
      if (n + 1 < maxBatches) await yieldBatch();
    }
    return totals;
  } catch (error) {
    // A connection that failed while acquiring a session lock must not go back into the pool.
    discard = true;
    throw error;
  } finally {
    try {
      if (heldKey !== undefined) await client.query('SELECT pg_advisory_unlock($1,$2)', [lockNamespace,heldKey]);
    } catch (error) {
      discard = true;
      throw error;
    } finally {
      client.release(discard);
    }
  }
}

export function retentionTask(deps: RetentionSchedule) {
  let nextAttempt = -Infinity;
  const clock = deps.clock ?? (() => new Date());
  return async () => {
    const at = clock();
    if (deps.days === 0 || at.getTime() < nextAttempt) return;
    nextAttempt = at.getTime() + periodMs;
    await runRetentionPass({...deps, clock: () => at});
  };
}
