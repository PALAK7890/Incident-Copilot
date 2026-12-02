import type { Pool } from 'pg';
import type { scoreCommit } from '../analysis/scoring.js';
import type { LlmResult } from '../llm/response.js';
import { rankFinal } from './scoring.js';

export async function loadRankingInput(db: Pool, incidentId: string) {
  const incident = await db.query<{
    message: string; latest_message: string | null; stack_trace: string | null;
    github_repo: string | null; llm_input_hash: string | null; llm_result: LlmResult | null;
  }>(
    'SELECT i.message, i.llm_input_hash, i.llm_result, p.github_repo, e.latest_message, e.stack_trace ' +
    'FROM incidents i JOIN projects p ON p.id = i.project_id ' +
    'LEFT JOIN LATERAL (SELECT message AS latest_message, stack_trace FROM events ' +
    'WHERE project_id = i.project_id AND incident_id = i.id ORDER BY created_at DESC, id DESC LIMIT 1) e ON true ' +
    'WHERE i.id = $1', [incidentId],
  );
  const suspects = await db.query<{
    commitSha: string; deterministicScore: number; committedAt: Date | null;
    evidence: ReturnType<typeof scoreCommit>['evidence'];
  }>(
    'SELECT commit_sha AS "commitSha", score AS "deterministicScore", committed_at AS "committedAt", evidence ' +
    'FROM suspects WHERE incident_id = $1 ORDER BY rank', [incidentId],
  );
  return { incident: incident.rows[0], suspects: suspects.rows };
}

export async function saveRanking(
  db: Pool, incidentId: string, suspects: Parameters<typeof rankFinal>[0], hash: string, result: LlmResult,
) {
  const client = await db.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    for (const suspect of rankFinal(suspects, result)) {
      await client.query(
        'UPDATE suspects SET llm_confidence = $3, llm_reasoning = $4, llm_citations = $5, final_score = $6, rank = $7 ' +
        'WHERE incident_id = $1 AND commit_sha = $2',
        [incidentId, suspect.commitSha, suspect.llmConfidence, suspect.llmReasoning,
          suspect.citations === null ? null : JSON.stringify(suspect.citations), suspect.finalScore, suspect.rank],
      );
    }
    await client.query(
      "UPDATE incidents SET llm_status = 'done', llm_error = NULL, llm_summary = $2, llm_root_cause = $3, " +
      'llm_input_hash = $4, llm_result = $5, ranked_at = now() WHERE id = $1',
      [incidentId, result.summary, result.rootCause, hash, JSON.stringify(result)],
    );
    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
