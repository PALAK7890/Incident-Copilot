import type { Pool } from 'pg';
import { parseStack, stackErrorType } from '../fingerprint.js';
import { claimWork, whileClaimed } from '../worker-lease.js';
import { type Embedder, EmbeddingError } from './embeddingClient.js';
import { buildEmbeddingText, embeddingKey, toVectorLiteral } from './vector.js';

interface EmbeddingDeps { db: Pool; embedder: Embedder }
const fence = 'WHERE id = $1 AND embed_worker_token IS NOT DISTINCT FROM $2::uuid';
const release = 'embed_worker_token = NULL, embed_worker_lease_until = NULL';
export const claimNextForEmbedding = (db: Pool) => claimWork(db, 'embedding');

export async function embedIncident(id: string, { db, embedder }: EmbeddingDeps, token?: string) {
  const { rows: [row] } = await db.query(
    `SELECT i.embed_model, i.embed_input_hash, i.embedding IS NOT NULL AS cached,
       coalesce(e.message,i.message) AS message, coalesce(e.stack_trace,'') AS stack
     FROM incidents i LEFT JOIN LATERAL (
       SELECT message, stack_trace FROM events WHERE project_id=i.project_id AND incident_id=i.id
       ORDER BY created_at DESC, id DESC LIMIT 1
     ) e ON true WHERE i.id=$1 AND i.embed_worker_token IS NOT DISTINCT FROM $2::uuid`, [id, token]);
  if (!row) return;
  const text = buildEmbeddingText({ errorType: stackErrorType(row.stack), message: row.message, frames: parseStack(row.stack) });
  const hash = embeddingKey(embedder.model, text);
  const done = "UPDATE incidents SET embed_status='done', embed_error=NULL, " + release;
  if (row.cached && row.embed_model === embedder.model && row.embed_input_hash === hash) {
    await db.query(done + ' ' + fence, [id, token]);
    return;
  }
  let literal: string;
  try {
    literal = toVectorLiteral(await embedder.embed(text));
  } catch (err) {
    const code = err instanceof EmbeddingError ? err.code : 'bad_response';
    await db.query("UPDATE incidents SET embed_status='failed', embed_error=$3, " + release + ' ' + fence, [id, token, code]);
    return;
  }
  await db.query(done + ', embedding=$3::vector, embed_model=$4, embed_input_hash=$5, embedded_at=now() ' + fence,
    [id, token, literal, embedder.model, hash]);
}
export async function runEmbeddingOnce(deps: EmbeddingDeps) {
  const claim = await claimNextForEmbedding(deps.db);
  if (!claim) return null;
  await whileClaimed(deps.db, claim.worker_token, claim.id,
    () => embedIncident(claim.id, deps, claim.worker_token), 'embedding');
  return claim.id;
}
