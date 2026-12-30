// The SDK ships independently of the TypeScript server. Keep these limits aligned with POST /events.
const limits = { message: 4096, stackTrace: 32768, release: 100, environment: 50 };

function redact(value, apiKey) {
  return value.replaceAll(apiKey, '[REDACTED]')
    .replace(/\bgsk_[A-Za-z0-9_-]{20,}/g, '[REDACTED]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{36,}\b|github_pat_[A-Za-z0-9_]{20,}|\bic_[0-9a-f]{64}\b/g, '[REDACTED]')
    .replace(/(\b(?:password|passwd|secret|token|api[_-]?key)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;]+)/gi,
      '$1[REDACTED]');
}

function describeThrown(value) {
  if (value == null) return 'Unknown error';
  if (typeof value === 'string') return value;
  try {
    const ancestors = [];
    const json = JSON.stringify(value, function (_key, item) {
      if (typeof item === 'bigint') return String(item);
      if (!item || typeof item !== 'object') return item;
      while (ancestors.length && ancestors.at(-1) !== this) ancestors.pop();
      if (ancestors.includes(item)) return '[Circular]';
      ancestors.push(item);
      return item;
    });
    return 'Non-error thrown: ' + (json ?? String(value));
  } catch {
    return 'Non-error thrown: [unserializable]';
  }
}

/** Convert a thrown value and optional event metadata to the ingestion wire format. */
export function makeEvent(error, config, extra) {
  const native = error instanceof Error;
  const title = native ? Error.prototype.toString.call(error) : 'Error: ' + describeThrown(error);
  const stack = native && typeof error.stack === 'string' ? error.stack : title;
  const event = {
    message: redact(title, config.apiKey).trim().slice(0, limits.message) || 'Error',
    stackTrace: redact(stack, config.apiKey).slice(0, limits.stackTrace),
  };
  for (const field of ['release', 'environment']) {
    const value = extra?.[field] ?? config[field];
    if (typeof value === 'string') event[field] = redact(value, config.apiKey).slice(0, limits[field]);
  }
  const service = extra?.service ?? config.service;
  const dependencies = extra?.dependencies ?? config.dependencies;
  if (service) event.service = service;
  if (dependencies) event.dependencies = dependencies;
  return event;
}
