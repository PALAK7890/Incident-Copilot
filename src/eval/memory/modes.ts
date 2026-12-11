import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { configuredEmbedder, httpModel, localEmbedder, type Embedder } from '../../memory/embeddingClient.js';
import { dimensions, embeddingKey } from '../../memory/vector.js';

export const modes = ['local','replay','record','live'] as const;
export const recording = z.strictObject({ key: z.string(), model: z.string(), embedding: z.array(z.number()).length(dimensions) });
export function evalEmbedder(mode: typeof modes[number], env: NodeJS.ProcessEnv, dir: string, transport = fetch): Embedder {
  if (mode === 'local') return localEmbedder;
  const model = httpModel(env.EMBEDDING_MODEL, env.EMBEDDING_API_KEY?.trim());
  if (mode === 'replay') return { model, async embed(text) {
    const key = embeddingKey(model, text);
    let raw: string;
    try { raw = await readFile(join(dir, key + '.json'), 'utf8'); }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('replay_miss'); throw err; }
    const parsed = recording.parse(JSON.parse(raw));
    if (parsed.key !== key || parsed.model !== model) throw new Error('invalid_recording');
    return parsed.embedding;
  }};
  const live = configuredEmbedder({...env, EMBEDDING_PROVIDER: 'http'}, transport);
  if (mode === 'live') return live;
  return { model, async embed(text) {
    const key = embeddingKey(model, text);
    const embedding = (await live.embed(text)).map(value => Number(value.toFixed(6)));
    await mkdir(dir, { recursive: true });
    const temp = join(dir, randomUUID() + '.tmp');
    try {
      await writeFile(temp, JSON.stringify({ key, model, embedding }) + '\n', { mode: 0o600 });
      await rename(temp, join(dir, key + '.json'));
    } finally { await rm(temp, {force:true}); }
    return embedding;
  }};
}
