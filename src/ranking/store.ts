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
