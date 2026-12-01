import { z } from 'zod';

const configSchema = z.object({
  ANALYSIS_POLL_MS: z.coerce.number().int().min(0).max(2_147_483_647).default(5000),
  ANALYSIS_LOOKBACK_DAYS: z.coerce.number().int().min(1).max(36500).default(7),
  ANALYSIS_MAX_COMMITS: z.coerce.number().int().min(1).max(100).default(30),
  ANALYSIS_TOP_N: z.coerce.number().int().min(1).default(5),
});

export function analysisConfig(env: NodeJS.ProcessEnv = process.env) {
  const values = configSchema.parse(env);
  return {
    pollMs: values.ANALYSIS_POLL_MS,
    lookbackDays: values.ANALYSIS_LOOKBACK_DAYS,
    maxCommits: values.ANALYSIS_MAX_COMMITS,
    topN: values.ANALYSIS_TOP_N,
  };
}
