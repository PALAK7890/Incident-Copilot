import { createHash } from 'node:crypto';
import { normalizeMessage, type StackFrame } from '../fingerprint.js';
import { redactSecrets } from '../redact.js';

export const dimensions = 1536;
export const localModel = 'local-hash-v1';

interface EmbeddingInput {
  errorType: string; message: string; frames: (Pick<StackFrame, 'file' | 'functionName'> & { inApp?: boolean })[];
}
export function buildEmbeddingText({ errorType, message, frames }: EmbeddingInput) {
  const paths = frames.filter(f => f.inApp !== false && !/(?:^|\/)node_modules\/|^node:|^internal\//.test(f.file))
    .slice(0, 5).map(f => f.functionName + '@' + f.file).join(' > ');
  // Remove credentials before number normalization can alter the credential pattern.
  return redactSecrets('type: ' + errorType + '\nmessage: ' + normalizeMessage(redactSecrets(message))
    + '\nframes: ' + paths).slice(0, 2000);
}
export function embeddingKey(model: string, text: string) {
  return createHash('sha256').update(model + '\n' + text).digest('hex');
}

export function hashEmbed(text: string, dims = dimensions): number[] {
  if (!Number.isSafeInteger(dims) || dims < 1) throw new RangeError('Invalid vector dimensions');
  const vector = Array<number>(dims).fill(0);
  const tokens = text.toLowerCase().match(/[a-z0-9_$]+/g) ?? [];
  function add(feature: string, weight: number) {
    const hash = createHash('sha256').update(feature).digest();
    const i = hash.readUInt32BE(0) % dims;
    vector[i] = vector[i]! + ((hash[4]! & 1) ? -weight : weight);
  }
  tokens.forEach((token, i) => {
    add(token, 1);
    if (i) add(tokens[i - 1] + ' ' + token, 0.5);
  });
  const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0));
  return norm ? vector.map(x => x / norm) : vector;
}
export function cosineSimilarity(a: number[], b: number[]) {
  if (a.length !== b.length) throw new RangeError('Vector lengths differ');
  let dot = 0, left = 0, right = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!, y = b[i]!;
    dot += x * y; left += x * x; right += y * y;
  }
  return left && right ? dot / Math.sqrt(left * right) : 0;
}
export function toVectorLiteral(vector: number[], dims = dimensions) {
  if (vector.length !== dims || !Array.from(vector).every(Number.isFinite)) throw new RangeError('Invalid embedding');
  return '[' + vector.join(',') + ']';
}
