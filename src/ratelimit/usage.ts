import type { Pool } from 'pg';

export async function reserveDailyEvent(db: Pool, projectId: string, limit: number, now: number) {
  if (limit === 0) return true;
  const day = new Date(now).toISOString().slice(0, 10);
  const result = await db.query(
    `INSERT INTO project_usage (project_id, day, events) VALUES ($1, $2, 1)
     ON CONFLICT (project_id, day) DO UPDATE SET events = project_usage.events + 1
     WHERE project_usage.events < $3 RETURNING events`,
    [projectId, day, limit],
  );
  return result.rowCount === 1;
}
