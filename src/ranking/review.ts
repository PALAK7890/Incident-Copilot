import { createHash } from 'node:crypto';
import type { LlmClient } from '../llm/client.js';
import type { buildPrompt } from '../llm/prompt.js';
import { parseLlmResponse } from '../llm/response.js';

export async function reviewSuspects(llm: LlmClient, prompt: ReturnType<typeof buildPrompt>) {
  const { system, user, includedFiles } = prompt;
  const first = parseLlmResponse(await llm.complete({ system, user }), includedFiles);
  if (first.ok) return first;

  return parseLlmResponse(await llm.complete({
    system,
    user: user + '\n\nYour previous reply was invalid (' + first.reason + '). Reply with ONLY the JSON object.',
  }), includedFiles);
}

export function promptKey({ system, user }: { system: string; user: string }) {
  return createHash('sha256').update(system + '\n' + user).digest('hex');
}
