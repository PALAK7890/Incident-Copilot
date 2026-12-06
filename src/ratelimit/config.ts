const defaults = {
  RATE_LIMIT_IP_PER_MIN: 1200,
  AUTH_FAIL_PER_MIN: 20,
  API_PER_MIN_PER_PROJECT: 300,
  EVENTS_PER_MIN_PER_PROJECT: 600,
  EVENTS_PER_DAY_PER_PROJECT: 50000,
  EVENTS_RETAINED_PER_INCIDENT: 50,
  RATE_LIMIT_MAX_KEYS: 10000,
  TRUST_PROXY: 0,
};

function integer(raw: string | undefined, min: number, max: number) {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : undefined;
}

export function rateLimitConfig(env: NodeJS.ProcessEnv = process.env) {
  const read = (key: keyof typeof defaults, min = 0, max = Number.MAX_SAFE_INTEGER) =>
    integer(env[key], min, max) ?? defaults[key];
  return {
    ipPerMin: read('RATE_LIMIT_IP_PER_MIN'),
    authFailPerMin: read('AUTH_FAIL_PER_MIN'),
    apiPerMin: read('API_PER_MIN_PER_PROJECT'),
    eventsPerMin: read('EVENTS_PER_MIN_PER_PROJECT'),
    eventsPerDay: read('EVENTS_PER_DAY_PER_PROJECT', 0, 2147483647),
    retained: read('EVENTS_RETAINED_PER_INCIDENT', 1),
    maxKeys: read('RATE_LIMIT_MAX_KEYS', 1),
    trustProxy: read('TRUST_PROXY', 0, 5),
  };
}

export function productionRateLimitErrors(env: NodeJS.ProcessEnv) {
  const errors: string[] = [];
  if (integer(env.TRUST_PROXY, 0, 5) === undefined) errors.push('TRUST_PROXY');
  for (const key of ['RATE_LIMIT_IP_PER_MIN', 'EVENTS_PER_MIN_PER_PROJECT']) {
    if (integer(env[key], 0, Number.MAX_SAFE_INTEGER) === 0) errors.push(key);
  }
  return errors;
}
