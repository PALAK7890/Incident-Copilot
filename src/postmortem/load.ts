import type { PoolClient } from 'pg';
import { normalizeMessage, parseStack, stackErrorType } from '../fingerprint.js';
import { regressionOf } from '../memory/selection.js';
import type { Facts } from './facts.js';

export async function loadFacts(db: PoolClient, id: string) {
  const {rows: [i]} = await db.query(
    `SELECT i.project_id,i.message,i.event_count,i.first_seen,i.last_seen,i.resolved_at,
       i.analyzed_at,i.resolution_note,i.fix_commit_sha,i.llm_summary,i.llm_root_cause,
       p.name,pm.generated_by,pm.input_hash,pm.edited FROM incidents i
     JOIN projects p ON p.id=i.project_id JOIN postmortems pm ON pm.incident_id=i.id
     WHERE i.id=$1 AND i.status='resolved'`, [id]);
  if (!i) throw new Error('not_resolved');
  const {rows: [event]} = await db.query(
    'SELECT message, stack_trace, release FROM events WHERE project_id=$1 AND incident_id=$2 ORDER BY created_at,id LIMIT 1',
    [i.project_id,id]);
  const suspects = await db.query<Facts['suspects'][number]>(
    'SELECT commit_sha AS sha, score, message, llm_reasoning AS reasoning FROM suspects WHERE incident_id=$1 ORDER BY rank,id', [id]);
  const previous = await db.query(
    `SELECT prior.id, prior.resolved_at, prior.last_seen FROM incidents prior
     JOIN incidents target ON prior.project_id=target.project_id AND prior.fingerprint=target.fingerprint
     WHERE target.id=$1 AND prior.id<>target.id AND prior.status='resolved'
       AND coalesce(prior.resolved_at,prior.last_seen) <= target.first_seen`, [id]);
  const stack = event?.stack_trace ?? '';
  const facts: Facts = {
    incident: {title: i.message, project: i.name, eventCount: i.event_count, firstSeen: i.first_seen.toISOString(),
      lastSeen: i.last_seen.toISOString(), resolvedAt: i.resolved_at?.toISOString() ?? null,
      analyzedAt: i.analyzed_at?.toISOString() ?? null, note: i.resolution_note, fixSha: i.fix_commit_sha,
      summary: i.llm_summary, rootCause: i.llm_root_cause},
    firstEvent: {errorType: stackErrorType(stack) || 'unknown', release: event?.release ?? null,
      message: normalizeMessage(event?.message ?? i.message),
      frames: parseStack(stack).slice(0,5).map(f => (f.functionName || '<anonymous>') + '@' + f.file)},
    suspects: suspects.rows, regressionOf: regressionOf(previous.rows.map(row => ({
      incidentId: row.id, lastSeen: row.last_seen.toISOString(), resolvedAt: row.resolved_at?.toISOString() ?? null,
      sameFingerprint: true, status: 'resolved',
    }))),
  };
  return {facts, projectId: i.project_id as string, priorHash: i.generated_by === 'llm' && !i.edited ? i.input_hash : null};
}
