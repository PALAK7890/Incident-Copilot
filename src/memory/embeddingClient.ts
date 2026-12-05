import { redactSecrets } from '../redact.js';
import { hashEmbed, dimensions as defaultDimensions, localModel } from './vector.js';
import { memoryConfig } from './config.js';

export interface Embedder { model: string; embed(text: string): Promise<number[]> }
type ErrorCode = 'unauthorized' | 'rate_limited' | 'bad_request' | 'unavailable' | 'timeout' | 'http_error' | 'bad_response';
export class EmbeddingError extends Error {
  constructor(readonly code: ErrorCode) { super(code); }
}
export function httpBase(input: string) {
  let url: URL;
  try { url = new URL(input); } catch { throw new Error('Invalid EMBEDDING_BASE_URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
    throw new Error('Invalid EMBEDDING_BASE_URL');
  return url.href.replace(/\/+$/, '');
}
export function httpModel(value: string | undefined, key?: string) {
  const model = value?.trim();
  if (!model || model === localModel || redactSecrets(model) !== model || (key && model.includes(key))) {
    throw new Error('Invalid EMBEDDING_MODEL');
  }
  return model;
}
export function createEmbeddingClient({ baseUrl, apiKey, model, dimensions = defaultDimensions, timeoutMs = 15000,
  fetch: transport = fetch }: { baseUrl: string; apiKey: string; model: string; dimensions?: number;
    timeoutMs?: number; fetch?: typeof fetch }): Embedder {
  model = httpModel(model, apiKey);
  const endpoint = httpBase(baseUrl) + '/embeddings';
  return { model, async embed(text) {
    try {
      const response = await transport(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
        headers: {Authorization: 'Bearer ' + apiKey, 'content-type': 'application/json'},
        body: JSON.stringify({model, input: text, dimensions}) });
      if (!response.ok) {
        const codes: Record<number, ErrorCode> = {400: 'bad_request', 401: 'unauthorized', 429: 'rate_limited'};
        throw new EmbeddingError(codes[response.status] ?? (response.status >= 500 ? 'unavailable' : 'http_error'));
      }
      const data = await response.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) throw new EmbeddingError('bad_response');
        throw error;
      });
      const vec: unknown = data?.data?.[0]?.embedding;
      if (!Array.isArray(vec) || vec.length !== dimensions || !vec.every(Number.isFinite))
        throw new EmbeddingError('bad_response');
      return vec;
    } catch (error) {
      if (error instanceof EmbeddingError) throw error;
      if (error instanceof Error && ['TimeoutError','AbortError'].includes(error.name)) throw new EmbeddingError('timeout');
      throw new EmbeddingError('http_error');
    }
  }};
}
export const localEmbedder: Embedder = {model: localModel, async embed(text) { return hashEmbed(text); }};
export function configuredEmbedder(env: NodeJS.ProcessEnv = process.env, transport = fetch) {
  if (memoryConfig(env).provider === 'local') return localEmbedder;
  for (const key of ['EMBEDDING_BASE_URL','EMBEDDING_MODEL','EMBEDDING_API_KEY']) {
    if (!env[key]?.trim()) throw new Error('Missing ' + key);
  }
  return createEmbeddingClient({baseUrl: env.EMBEDDING_BASE_URL!.trim(), model: env.EMBEDDING_MODEL!.trim(),
    apiKey: env.EMBEDDING_API_KEY!.trim(), fetch: transport});
}
