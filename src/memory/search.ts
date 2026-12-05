import type { Pool } from 'pg';
import { regressionOf, selectSimilar, type SimilarIncident } from './selection.js';

type Row = Omit<SimilarIncident, 'lastSeen' | 'resolvedAt'> & { lastSeen: Date; resolvedAt: Date | null };
const fields = `id AS "incidentId", message AS title, status, resolution_note AS "resolutionNote",
  fix_commit_sha AS "fixCommitSha", resolved_at AS "resolvedAt", event_count AS "eventCount", last_seen AS "lastSeen"`;

export async function findSimilar(id: string, project: string, { db, k, minSimilarity }:
  { db: Pool; k: number; minSimilarity: number }) {
  const { rows: [current] } = await db.query(
    'SELECT fingerprint, embed_model, embedding::text FROM incidents WHERE project_id=$1 AND id=$2', [project, id]);
  if (!current) return { similar: [], regressionOf: null };
  const scope = ' FROM incidents WHERE project_id=$1 AND id<>$2 ';
  const semantic = current.embedding && current.embed_model ? (await db.query<Row>(
    `SELECT ${fields}, false AS "sameFingerprint", 1 - (embedding <=> $4::vector) AS similarity` + scope +
    'AND embed_model=$3 AND embedding IS NOT NULL ORDER BY embedding <=> $4::vector, id DESC LIMIT 20',
    [project, id, current.embed_model, current.embedding])).rows : [];
  const matches = await db.query<Row>(
    `SELECT ${fields}, true AS "sameFingerprint", 1 AS similarity` + scope + 'AND fingerprint=$3',
    [project, id, current.fingerprint]);
  const byId = new Map<string, SimilarIncident>();
  for (const row of [...semantic, ...matches.rows]) {
    if (Number.isFinite(row.similarity)) byId.set(row.incidentId, {
      ...row, lastSeen: row.lastSeen.toISOString(), resolvedAt: row.resolvedAt?.toISOString() ?? null,
    });
  }
  const rows = [...byId.values()];
  return { similar: selectSimilar(rows, { k, minSimilarity }), regressionOf: regressionOf(rows) };
}
