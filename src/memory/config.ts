export const defaultThresholds = { local: 0.75, http: 0.75 };

export function memoryConfig(env: NodeJS.ProcessEnv = process.env) {
  const provider = env.EMBEDDING_PROVIDER ?? 'local';
  if (provider !== 'local' && provider !== 'http') throw new Error('Invalid EMBEDDING_PROVIDER');
  const k = Number(env.SIMILAR_K), min = Number(env.SIMILAR_MIN_SIMILARITY);
  return { provider, k: Number.isSafeInteger(k) && k > 0 ? k : 3,
    minSimilarity: min > 0 && min <= 1 ? min : defaultThresholds[provider] } as const;
}
