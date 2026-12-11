import { issuesWarning, validDailyLimit } from '../postmortem/config.js';
import { productionRateLimitErrors } from '../ratelimit/config.js';
import { httpBase, httpModel } from '../memory/embeddingClient.js';
import { keyMatchesProvider, parseProvider, providers } from './provider.js';

function exactOrigin(input: string) {
  try {
    const url = new URL(input);
    return ['http:', 'https:'].includes(url.protocol) && !input.includes('*') && url.origin === input;
  } catch { return false; }
}

export function validateProductionConfig(env: NodeJS.ProcessEnv, warn = console.warn) {
  const errors: string[] = [];
  if (env.NODE_ENV !== 'production') return { ok: true, errors };

  if (!/^postgres(?:ql)?:\/\//.test(env.DATABASE_URL ?? '')) errors.push('DATABASE_URL');
  if (env.PORT !== undefined && (!/^\d+$/.test(env.PORT) || Number(env.PORT) < 1 || Number(env.PORT) > 65535))
    errors.push('PORT');
  if (!(env.CORS_ORIGINS ?? '').split(',').every(origin => exactOrigin(origin.trim()))) errors.push('CORS_ORIGINS');
  const limit = env.ANALYSIS_DAILY_LLM_LIMIT;
  if (limit !== undefined && (!/^\d+$/.test(limit) || !Number.isSafeInteger(Number(limit))))
    errors.push('ANALYSIS_DAILY_LLM_LIMIT');

  if (env.RETENTION_DAYS !== undefined && !validDailyLimit(env.RETENTION_DAYS)) errors.push('RETENTION_DAYS');
  if (env.PM_DAILY_LIMIT !== undefined && !validDailyLimit(env.PM_DAILY_LIMIT)) errors.push('PM_DAILY_LIMIT');
  if (!env.GITHUB_ISSUES_TOKEN?.trim()) warn(issuesWarning);
  errors.push(...productionRateLimitErrors(env));
  if (!env.GITHUB_TOKEN?.trim()) warn('GITHUB_TOKEN is unset. GitHub analysis will be skipped.');
  const embedding = env.EMBEDDING_PROVIDER ?? 'local';
  if (embedding === 'http') {
    try { httpBase(env.EMBEDDING_BASE_URL ?? ''); } catch { errors.push('EMBEDDING_BASE_URL'); }
    if (!env.EMBEDDING_API_KEY?.trim()) errors.push('EMBEDDING_API_KEY');
    try { httpModel(env.EMBEDDING_MODEL, env.EMBEDDING_API_KEY?.trim()); } catch { errors.push('EMBEDDING_MODEL'); }
  } else if (embedding !== 'local') errors.push('EMBEDDING_PROVIDER');

  const provider = parseProvider(env.LLM_PROVIDER);
  if (!provider) errors.push('LLM_PROVIDER');
  else {
    const { keyEnv } = providers[provider];
    const key = env[keyEnv]?.trim();
    if (!key) warn(keyEnv + ' is unset. Model ranking will be skipped.');
    else if (!keyMatchesProvider(provider, key)) errors.push(keyEnv);
  }
  return { ok: errors.length === 0, errors };
}
