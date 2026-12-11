import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { inTransaction } from '../db.js';
import { createKey, hashKey } from '../keys.js';
import { parseStack } from '../fingerprint.js';
import { templateDraft } from '../postmortem/facts.js';
import { loadFacts } from '../postmortem/load.js';
import { samples } from './scenarios.js';

type Selector = {id: string} | {name: string};
async function chooseProject(client: PoolClient, selector: Selector): Promise<{id: string; apiKey?: string}> {
  if ('id' in selector) {
    const {rows:[row]} = await client.query<{id: string}>('SELECT id FROM projects WHERE id=$1 FOR UPDATE',[selector.id]);
    if (!row) throw new Error('Project ID does not exist.');
    return row;
  }
  // Names need not be unique in production. Serialize concurrent first-time seeds for one name.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('seed-demo:' || $1, 0))",[selector.name]);
  const {rows} = await client.query<{id: string}>('SELECT id FROM projects WHERE name=$1 LIMIT 2 FOR UPDATE',[selector.name]);
  if (rows.length > 1) throw new Error('Several projects have that name. Select one with --project-id.');
  if (rows[0]) return rows[0];
  const apiKey = createKey();
  const created = await client.query<{id: string}>('INSERT INTO projects(name,api_key_hash) VALUES($1,$2) RETURNING id',
    [selector.name,hashKey(apiKey)]);
  return {id:created.rows[0]!.id,apiKey};
}

const day = 86_400_000;
const minute = 60_000;

async function insertSample(client: PoolClient, projectId: string, sample: typeof samples[number], now: number) {
  const {slug,area,operation,symptom,status} = sample;
  const fingerprint = 'demo-' + (sample.previousSlug ?? slug);
  const title = '[demo] ' + area + ': ' + symptom;

  // The two resolved inventory incidents share a fingerprint and have distinct, stable titles.
  const exists = await client.query('SELECT 1 FROM incidents WHERE project_id=$1 AND fingerprint=$2 AND message=$3',
    [projectId,fingerprint,title]);
  if (exists.rowCount) return false;

  const start = now - sample.daysAgo * day;
  const count = Math.min(3,sample.events);
  const firstSeen = new Date(start);
  const lastSeen = new Date(start + (count-1)*minute);
  const analyzedAt = new Date(lastSeen.getTime()+minute);
  const resolvedAt = status === 'resolved' ? new Date(analyzedAt.getTime()+minute) : null;
  const syntheticSha = createHash('sha1').update('incident-copilot-demo/' + slug).digest('hex');
  const inserted = await client.query<{id: string}>(
    `INSERT INTO incidents(project_id,fingerprint,message,status,first_seen,last_seen,event_count,
      analysis_status,analyzed_at,llm_status,resolved_at,resolution_note,fix_commit_sha)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'done',$8,'skipped',$9,$10,$11) RETURNING id`,
    [projectId,fingerprint,title,status,firstSeen,lastSeen,sample.events,analyzedAt,resolvedAt,
      sample.note ?? null,sample.note ? syntheticSha : null]);
  const incidentId = inserted.rows[0]!.id;
  const file = 'src/' + area + '/' + operation + '.js';
  const stack = 'Error: ' + title + '\n    at ' + operation + ' (' + file + ':42:12)\n    at handleDemo (src/demo/handler.js:18:5)';
  const frames = parseStack(stack);
  for (let n=0; n<count; n++) {
    await client.query(
      `INSERT INTO events(project_id,incident_id,fingerprint,message,stack_trace,frames,release,environment,created_at)
       VALUES ($1,$2,$3,$4,$5,$6,'demo-build','demo',$7)`,
      [projectId,incidentId,fingerprint,title,stack,JSON.stringify(frames),new Date(start+n*minute)]);
  }
  if (status !== 'resolved') {
    const evidence = [{frameIndex:0,function:operation,file,line:42,matchedRepoPath:file,fileMatched:true,lineMatched:true}];
    await client.query(
      `INSERT INTO suspects(incident_id,rank,commit_sha,score,message,author,committed_at,evidence)
       VALUES ($1,1,$2,1,$3,'Demo maintainer',$4,$5)`,
      [incidentId,syntheticSha,'[demo] adjust ' + operation + ' handling',new Date(start-day),JSON.stringify(evidence)]);
  }
  if (sample.draft) {
    await client.query("INSERT INTO postmortems(incident_id,status) VALUES($1,'pending')",[incidentId]);
    const {facts} = await loadFacts(client,incidentId);
    await client.query(
      `UPDATE postmortems SET content=$2, generated_by='template',status='draft',version=1,
       created_at=$3,updated_at=$3,generated_at=$3 WHERE incident_id=$1`,
      [incidentId,templateDraft(facts),resolvedAt]);
  }
  return true;
}

export function seedDemo(db: Pool, selector: Selector, now = Date.now()) {
  return inTransaction(db,async client => {
    const project = await chooseProject(client,selector);
    let inserted = 0;
    for (const sample of samples) if (await insertSample(client,project.id,sample,now)) inserted++;
    return {projectId:project.id,apiKey:project.apiKey,inserted,skipped:samples.length-inserted};
  });
}
