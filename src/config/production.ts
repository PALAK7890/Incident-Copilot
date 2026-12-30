import { issuesWarning } from '../postmortem/config.js';
import { productionNumericErrors, validPort } from './numeric.js';
import { httpBase, httpModel } from '../memory/embeddingClient.js';
import { keyMatchesProvider, parseProvider, providers } from './provider.js';

function postgresUrl(input: string) {
  try {
    const url = new URL(input);
    return ['postgres:', 'postgresql:'].includes(url.protocol) && !!url.hostname && !/\s/.test(input);
  } catch { return false; }
}

function exactOrigin(input: string) {
  try {
    const url = new URL(input);
    return ['http:', 'https:'].includes(url.protocol) && !input.includes('*') && url.origin === input;
  } catch { return false; }
}

export function validateProductionConfig(env: NodeJS.ProcessEnv, warn = console.warn) {
  const errors: string[] = [];
  if (env.NODE_ENV !== 'production') return { ok: true, errors };

  if (!postgresUrl(env.DATABASE_URL ?? '')) errors.push('DATABASE_URL');
  if (env.PORT !== undefined && !validPort(env.PORT)) errors.push('PORT');
  if (!(env.CORS_ORIGINS ?? '').split(',').every(origin => exactOrigin(origin.trim()))) errors.push('CORS_ORIGINS');
  errors.push(...productionNumericErrors(env));
  if (!env.GITHUB_ISSUES_TOKEN?.trim()) warn(issuesWarning);
  if (!env.GITHUB_TOKEN?.trim()) warn('GITHUB_TOKEN is unset. Private GitHub repositories will be skipped.');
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
