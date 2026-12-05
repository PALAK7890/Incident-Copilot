import { z } from 'zod';
import { parseProvider, providers } from '../config/provider.js';

const integerSetting = (fallback: number, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(1).max(max).catch(fallback);

const configSchema = z.object({
  ANALYSIS_POLL_MS: z.coerce.number().int().min(0).max(2_147_483_647).default(5000),
  ANALYSIS_LOOKBACK_DAYS: z.coerce.number().int().min(1).max(36500).default(7),
  ANALYSIS_MAX_COMMITS: z.coerce.number().int().min(1).max(100).default(30),
  LLM_DETERMINISTIC_WEIGHT: z.string().trim().min(1).transform(Number).pipe(z.number().min(0).max(1)).catch(0.4),
  LLM_MODEL: z.string().trim().optional(),
  LLM_TIMEOUT_MS: integerSetting(30000, 2_147_483_647),
  LLM_MAX_TOKENS: integerSetting(1500),
  LLM_MAX_SUSPECTS: integerSetting(5, 2_147_483_647),
  LLM_MAX_PROMPT_CHARS: integerSetting(24000),
  ANALYSIS_DAILY_LLM_LIMIT: z.coerce.number().int().nonnegative().default(100).catch(100),
  ANALYSIS_TOP_N: z.coerce.number().int().min(1).default(5),
});

export function analysisConfig(env: NodeJS.ProcessEnv = process.env) {
  const llmProvider = parseProvider(env.LLM_PROVIDER);
  if (!llmProvider) throw new Error('Invalid LLM_PROVIDER');
  const values = configSchema.parse(env);
  return {
    llmProvider,
    dailyLlmLimit: values.ANALYSIS_DAILY_LLM_LIMIT,
    pollMs: values.ANALYSIS_POLL_MS,
    lookbackDays: values.ANALYSIS_LOOKBACK_DAYS,
    maxCommits: values.ANALYSIS_MAX_COMMITS,
    deterministicWeight: values.LLM_DETERMINISTIC_WEIGHT,
    topN: values.ANALYSIS_TOP_N,
    llm: {
      model: values.LLM_MODEL || providers[llmProvider].defaultModel,
      timeoutMs: values.LLM_TIMEOUT_MS,
      maxTokens: values.LLM_MAX_TOKENS,
      maxSuspects: values.LLM_MAX_SUSPECTS,
      maxPromptChars: values.LLM_MAX_PROMPT_CHARS,
    },
  };
}
