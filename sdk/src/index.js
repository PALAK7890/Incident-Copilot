import { createDelivery } from './delivery.js';

let session;
let lastStats = { sent: 0, droppedDedupe: 0, droppedRateLimit: 0, droppedQueue: 0, failed: 0 };

function limit(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(value) && value >= 0 && value <= max ? value : fallback;
}

/** Configure reporting for this process. @param {import('../index.d.ts').InitOptions} options */
export function init(options = {}) {
  if (typeof options?.apiKey !== 'string' || !options.apiKey.trim()) throw new Error('apiKey is required');
  if (typeof options.endpoint !== 'string' || !options.endpoint.trim()) throw new Error('endpoint is required');
  close();
  const emitter = options.process ?? process;
  const exit = options.exit ?? (code => process.exit(code));
  const delivery = createDelivery({
    ...options,
    endpoint: options.endpoint.trim().replace(/\/+$/, ''),
    fetch: options.fetch ?? globalThis.fetch,
    timeoutMs: limit(options.timeoutMs, 3000, 2_147_483_647),
    dedupeWindowMs: limit(options.dedupeWindowMs, 60000),
    maxEventsPerMinute: limit(options.maxEventsPerMinute, 30),
    maxQueue: limit(options.maxQueue, 100),
  });
  let crashing = false;
  async function uncaught(error) {
    if (crashing) return;
    crashing = true;
    try {
      void delivery.capture(error);
      await delivery.flush(2000);
    } finally {
      exit(1);
    }
  }
  const rejected = reason => { void delivery.capture(reason); };
  emitter.on('uncaughtException', uncaught);
  emitter.on('unhandledRejection', rejected);
  session = { emitter, uncaught, rejected, delivery };
  lastStats = delivery.stats;
}

/** Report a thrown value. @param {unknown} error @param {import('../index.d.ts').EventMetadata} [extra] */
export async function captureException(error, extra) {
  await session?.delivery.capture(error, extra);
}

/** Express error middleware. Start reporting before forwarding the original error. */
export function expressErrorHandler() {
  return (error, _req, _res, next) => {
    void captureException(error);
    next(error);
  };
}

/** Wait up to timeoutMs for outstanding sends. @param {number} [timeoutMs] */
export async function flush(timeoutMs = 2000) {
  await session?.delivery.flush(limit(timeoutMs, 2000, 2_147_483_647));
}

/** Read a snapshot of delivery counters. */
export function getStats() {
  return { ...lastStats };
}

/** Remove this SDK's listeners and cancel outstanding work. */
export function close() {
  if (!session) return;
  const { emitter, uncaught, rejected, delivery } = session;
  session = undefined;
  emitter.removeListener('uncaughtException', uncaught);
  emitter.removeListener('unhandledRejection', rejected);
  delivery.close();
}
