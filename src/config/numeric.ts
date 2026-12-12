// Check raw input before any development fallback or Number('') coercion.
function integer(min: number, max = Number.MAX_SAFE_INTEGER) {
  return (raw: string) => /^\d+$/.test(raw) && Number(raw) >= min && Number(raw) <= max;
}

function fraction(raw: string) {
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw) && Number(raw) <= 1;
}

export const validPort = integer(1, 65535);

const settings = {
  ANALYSIS_DAILY_LLM_LIMIT: integer(0),
  ANALYSIS_POLL_MS: integer(0, 2_147_483_647),
  ANALYSIS_LOOKBACK_DAYS: integer(1, 36500),
  ANALYSIS_MAX_COMMITS: integer(1, 100),
  ANALYSIS_TOP_N: integer(1),
  LLM_TIMEOUT_MS: integer(1, 2_147_483_647),
  LLM_MAX_TOKENS: integer(1),
  LLM_MAX_SUSPECTS: integer(1, 2_147_483_647),
  LLM_MAX_PROMPT_CHARS: integer(1),
  LLM_DETERMINISTIC_WEIGHT: fraction,
  SIMILAR_K: integer(1),
  SIMILAR_MIN_SIMILARITY: (raw: string) => fraction(raw) && Number(raw) > 0,
  RETENTION_DAYS: integer(0),
  PM_DAILY_LIMIT: integer(0),
  TRUST_PROXY: integer(0, 5),
  RATE_LIMIT_IP_PER_MIN: integer(1),
  EVENTS_PER_MIN_PER_PROJECT: integer(1),
  AUTH_FAIL_PER_MIN: integer(0),
  API_PER_MIN_PER_PROJECT: integer(0),
  EVENTS_PER_DAY_PER_PROJECT: integer(0, 2_147_483_647),
  EVENTS_RETAINED_PER_INCIDENT: integer(1),
  RATE_LIMIT_MAX_KEYS: integer(1),
};

export function productionNumericErrors(env: NodeJS.ProcessEnv) {
  const errors: string[] = [];
  for (const [name, valid] of Object.entries(settings)) {
    const raw = env[name];
    if (raw === undefined ? name === 'TRUST_PROXY' : !valid(raw)) errors.push(name);
  }
  return errors;
}
