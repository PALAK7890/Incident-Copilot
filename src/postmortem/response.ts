import { z } from 'zod';
import { redactSecrets } from '../redact.js';
import { cleanProse, itemSchema, proseSchema, type Prose } from './schema.js';

const reply = proseSchema.extend({actionItems: z.array(itemSchema.extend({owner: z.unknown().optional()})).min(1).max(6)});
type Result = {ok: true; value: Prose} | {ok: false; reason: 'invalid_json' | 'no_json' | 'schema_mismatch'};
export function parsePostmortemResponse(text: string, allowedShas: string[]): Result {
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end < start) return {ok: false, reason: 'no_json'};
  let data: unknown;
  try { data = JSON.parse(text.slice(start,end+1)); } catch { return {ok: false, reason: 'invalid_json'}; }
  const parsed = reply.safeParse(data);
  if (!parsed.success) return {ok: false, reason: 'schema_mismatch'};
  const allowed = allowedShas.map(s => s.toLowerCase());
  const clean = (s: string) => redactSecrets(s).replace(/\b[0-9a-f]{7,40}\b/gi, token =>
    /\d/.test(token) && /[a-f]/i.test(token) && !allowed.some(sha => sha.startsWith(token.toLowerCase()))
      ? '[unverified commit]' : token);
  return {ok: true, value: cleanProse({...parsed.data, actionItems: parsed.data.actionItems.map(a => ({...a, owner: null}))}, clean)};
}
