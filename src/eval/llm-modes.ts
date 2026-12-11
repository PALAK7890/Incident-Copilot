import { providers } from '../config/provider.js';
import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createLlmClient, type LlmClient, type TokenUsage } from '../llm/client.js';
import { promptKey } from '../ranking/review.js';
import { redactSecrets } from '../redact.js';

export const modes = ['deterministic', 'live', 'record', 'replay'] as const;
export type Mode = typeof modes[number];
export const usageSchema = z.object({ inputTokens: z.int().nonnegative(), outputTokens: z.int().nonnegative() });
export const recordingSchema = z.strictObject({
  key: z.string().regex(/^[0-9a-f]{64}$/), model: z.string(), text: z.string(), usage: usageSchema.optional(),
});

export class ReplayMissError extends Error {
  readonly code = 'replay_miss';
  constructor() { super('replay_miss'); }
}

export function modeClient(mode: Mode, dir: string, options: Parameters<typeof createLlmClient>[0]): LlmClient | null {
  if (mode === 'deterministic') return null;
  if (mode === 'replay') return {
    async complete(prompt, onUsage) {
      const key = promptKey(prompt, options.provider, options.model);
      let contents: string;
      try {
        contents = await readFile(join(dir, key + '.json'), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ReplayMissError();
        throw error;
      }
      const recording = recordingSchema.parse(JSON.parse(contents));
      if (recording.key !== key) throw new Error('invalid recording key');
      if (recording.usage) onUsage?.(recording.usage);
      return recording.text;
    },
  };
  if (!options.apiKey.trim()) throw new Error(providers[options.provider ?? 'anthropic'].keyEnv + ' is required for live and record modes');
  const live = createLlmClient(options);
  if (mode === 'live') return live;
  return {
    async complete(prompt, onUsage) {
      let usage: TokenUsage | undefined;
      const reply = await live.complete(prompt, (value) => { usage = value; onUsage?.(value); });
      const key = promptKey(prompt, options.provider, options.model);
      const clean = (value: string) => redactSecrets(value.replaceAll(options.apiKey, '[REDACTED]'));
      let text = clean(reply);
      if (text !== reply) {
        // Redact inside structured string values without consuming their closing JSON quotes.
        try {
          text = JSON.stringify(JSON.parse(reply), (_key, value: unknown) =>
            typeof value === 'string' ? clean(value) : value);
        } catch {
          // Keep the redacted free-form reply for the normal validation and retry path.
        }
      }
      const recording = { key, model: clean(options.model), text, usage };
      await mkdir(dir, { recursive: true });
      const temp = join(dir, randomUUID() + '.tmp');
      try {
        await writeFile(temp, JSON.stringify(recording, null, 2) + '\n', { mode: 0o600 });
        await rename(temp, join(dir, key + '.json'));
      } finally {
        await rm(temp, { force: true });
      }
      return text;
    },
  };
}
