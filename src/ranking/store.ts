import { inTransaction } from '../db.js';
import type { Pool, PoolClient } from 'pg';
import type { Nomination, SuspectEvidence } from '../analysis/expansion.js';
import type { LlmResult } from '../llm/response.js';
import type { rankCandidates } from './scoring.js';

export async function loadRankingInput(db: Pool, incidentId: string) {
  const incident = await db.query<{
    message: string; latest_message: string | null; stack_trace: string | null;
    project_id: string; github_repo: string | null; llm_input_hash: string | null; llm_result: LlmResult | null;
  }>(
    'SELECT i.project_id, i.message, i.llm_input_hash, i.llm_result, p.github_repo, e.latest_message, e.stack_trace ' +
    'FROM incidents i JOIN projects p ON p.id = i.project_id ' +
    'LEFT JOIN LATERAL (SELECT message AS latest_message, stack_trace FROM events ' +
    'WHERE project_id = i.project_id AND incident_id = i.id ORDER BY created_at DESC, id DESC LIMIT 1) e ON true ' +
    'WHERE i.id = $1', [incidentId],
  );
  const suspects = await db.query<{
    commitSha: string; deterministicScore: number; committedAt: Date | null;
    nomination: Nomination; evidence: SuspectEvidence[];
  }>(
    'SELECT commit_sha AS "commitSha", score AS "deterministicScore", committed_at AS "committedAt", nomination, evidence ' +
    'FROM suspects WHERE incident_id = $1 ORDER BY rank', [incidentId],
  );
  return { incident: incident.rows[0], suspects: suspects.rows };
}

type Ranked = ReturnType<typeof rankCandidates>;

export async function saveRanking(db: Pool, incidentId: string, suspects: Ranked, hash: string,
  result: LlmResult, token?: string, cached = false) {
  await inTransaction(db, client => writeRanking(client, incidentId, suspects, hash, result, cached, token));
}

export async function writeRanking(client: PoolClient, incidentId: string, suspects: Ranked, hash: string,
  result: LlmResult, cached: boolean, token?: string) {
  const owned = await client.query(
    "UPDATE incidents SET llm_status = 'done', llm_error = NULL, llm_summary = $2, llm_root_cause = $3, " +
    'llm_input_hash = $4, llm_result = $5, ranked_at = statement_timestamp(), llm_ranked_from_cache = $7, ' +
    'llm_last_paid_at = CASE WHEN $7 THEN llm_last_paid_at ELSE statement_timestamp() END, ' +
    'worker_token = NULL, worker_lease_until = NULL ' +
    'WHERE id = $1 AND worker_token IS NOT DISTINCT FROM $6::uuid',
    [incidentId, result.summary, result.rootCause, hash, JSON.stringify(result), token, cached],
  );
  if (!owned.rowCount) return;

  for (const suspect of suspects) {
    await client.query(
      'UPDATE suspects SET llm_confidence = $3, llm_reasoning = $4, llm_citations = $5, final_score = $6, rank = $7 ' +
      'WHERE incident_id = $1 AND commit_sha = $2',
      [incidentId, suspect.commitSha, suspect.llmConfidence, suspect.llmReasoning,
        suspect.citations === null ? null : JSON.stringify(suspect.citations), suspect.finalScore, suspect.rank],
    );
  }
}
