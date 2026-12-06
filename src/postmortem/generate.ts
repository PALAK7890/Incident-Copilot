import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { inTransaction } from '../db.js';
import type { LlmClient } from '../llm/client.js';
import { LlmError } from '../llm/error.js';
import { claimWork, whileClaimed } from '../worker-lease.js';
import { templateDraft } from './facts.js';
import { loadFacts } from './load.js';
import { buildPostmortemPrompt } from './prompt.js';
import { parsePostmortemResponse } from './response.js';

interface Deps {
  db: Pool; llm: LlmClient | null; clock?: () => Date;
  config: {dailyLimit: number; model: string; maxChars: number};
}
export const claimNextForPostmortem = (db: Pool, at?: Date) => claimWork(db, 'postmortem', at);
const owned = "incident_id=$1 AND worker_token=$2 AND status='running' AND NOT edited";
const release = 'worker_token=NULL, worker_lease_until=NULL, updated_at=clock_timestamp()';

async function modelProse(llm: LlmClient, prompt: ReturnType<typeof buildPostmortemPrompt>, shas: string[]) {
  let user = prompt.user;
  for (let attempt = 0; attempt < 2; attempt++) {
    const parsed = parsePostmortemResponse(await llm.complete({system: prompt.system, user}), shas);
    if (parsed.ok) return parsed.value;
    user = prompt.user + '\nYour previous reply was invalid (' + parsed.reason + '). Reply with ONLY the JSON object.';
  }
  return null;
}

export async function generatePostmortem(id: string, deps: Deps, claim?: string) {
  const {db, llm, config, clock} = deps;
  const token = claim ?? (await claimWork(db, 'postmortem', clock?.(), id))?.worker_token;
  if (!token) return;
  await whileClaimed(db, token, id, async () => {
    try {
      await inTransaction(db, async tx => {
        const {facts, projectId, priorHash} = await loadFacts(tx, id);
        let content = templateDraft(facts), error: string | null = null, hash: string | null = null;
        let generator: 'llm' | 'template' = 'template';
        let prompt: ReturnType<typeof buildPostmortemPrompt> | undefined;
        try {
          prompt = buildPostmortemPrompt(facts, {maxChars: config.maxChars});
          hash = createHash('sha256').update(prompt.system + '\n' + prompt.user).digest('hex');
        } catch (e) {
          if (!(e instanceof RangeError)) throw e;
          error = 'prompt_too_large';
        }
        if (hash && priorHash === hash && config.dailyLimit > 0) {
          await tx.query("UPDATE postmortems SET status='draft', " + release + ' WHERE ' + owned,[id,token]);
          return;
        }
        let now = clock?.() ?? new Date();
        if (llm && prompt) {
          // As in ranking, hold the project lock through the model call and the fenced commit.
          await tx.query('SELECT id FROM projects WHERE id=$1 FOR NO KEY UPDATE',[projectId]);
          if (!(await tx.query('SELECT 1 FROM postmortems WHERE ' + owned,[id,token])).rowCount) return;
          now = clock?.() ?? new Date();
          const usage = await tx.query(`SELECT coalesce(sum(paid_on_day),0) AS used FROM postmortems p
            JOIN incidents i ON i.id=p.incident_id WHERE i.project_id=$1 AND
            (last_paid_at AT TIME ZONE 'UTC')::date=($2::timestamptz AT TIME ZONE 'UTC')::date`,[projectId,now]);
          if (Number(usage.rows[0].used) >= config.dailyLimit) error = 'daily_limit';
          else {
            const shas = facts.suspects.slice(0,3).map(s => s.sha);
            if (facts.incident.fixSha) shas.push(facts.incident.fixSha);
            try {
              const prose = await modelProse(llm, prompt, shas);
              if (prose) { content = {...prose, timeline: content.timeline}; generator = 'llm'; }
              else error = 'invalid_response';
            } catch (e) { error = e instanceof LlmError ? e.code : 'http_error'; }
          }
        }
        await tx.query(`UPDATE postmortems SET content=$3, generated_by=$4, input_hash=$5, error=$6, model=$7,
          generated_at=$8, status='draft', edited=false, version=version+1,
          paid_on_day=CASE WHEN $4='llm' THEN CASE WHEN (last_paid_at AT TIME ZONE 'UTC')::date =
            ($8::timestamptz AT TIME ZONE 'UTC')::date THEN paid_on_day+1 ELSE 1 END ELSE paid_on_day END,
          last_paid_at=CASE WHEN $4='llm' THEN $8 ELSE last_paid_at END, ` + release + ' WHERE ' + owned,
          [id,token,content,generator,hash,error,generator === 'llm' ? config.model : null,now]);
      });
    } catch (e) {
      await db.query("UPDATE postmortems SET status='failed', error='generation_failed', " + release + ' WHERE ' + owned,[id,token]);
      throw e;
    }
  }, 'postmortem');
}
export async function runPostmortemOnce(deps: Deps) {
  const claim = await claimNextForPostmortem(deps.db, deps.clock?.());
  if (!claim) return null;
  await generatePostmortem(claim.id, deps, claim.worker_token);
  return claim.id;
}
