import { claimWork } from '../worker-lease.js';
import type { Pool } from 'pg';

export async function claimNextIncident(db: Pool) {
  return claimWork(db, 'analysis');
}

export async function queueIncidentAnalysis(db: Pool, projectId: string, incidentId: string) {
  const result = await db.query<{ status: 'pending' | 'running' }>(
    `WITH target AS (
       SELECT id, analysis_status, llm_status, embed_status FROM incidents WHERE project_id = $1 AND id = $2 FOR UPDATE
     ), queued AS (
       UPDATE incidents SET analysis_status = 'pending', analysis_error = NULL, llm_status = 'pending',
         embed_status = 'pending', embed_error = NULL, llm_error = NULL, llm_summary = NULL, llm_root_cause = NULL, ranked_at = NULL
       FROM target WHERE incidents.id = target.id AND target.analysis_status <> 'running'
         AND target.llm_status <> 'running' AND target.embed_status <> 'running' RETURNING incidents.id
     ), previous AS (
       SELECT s.id, row_number() OVER (ORDER BY (s.nomination = 'stack_match') DESC, s.score DESC, s.committed_at DESC NULLS LAST, s.commit_sha COLLATE "C") AS rank
       FROM suspects s JOIN queued ON s.incident_id = queued.id
     ), reset_suspects AS (
       UPDATE suspects s SET rank = previous.rank, final_score = NULL, llm_confidence = NULL,
         llm_reasoning = NULL, llm_citations = NULL
       FROM previous WHERE s.id = previous.id AND s.final_score IS NOT NULL
     )
     SELECT CASE WHEN queued.id IS NULL THEN 'running' ELSE 'pending' END AS status
     FROM target LEFT JOIN queued ON queued.id = target.id`,
    [projectId, incidentId],
  );
  return result.rows[0]?.status ?? null;
}
