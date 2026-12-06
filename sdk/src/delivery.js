import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { makeEvent } from './event.js';

const minute = 60_000;

export const emptyStats = () => ({
  sent: 0, droppedDedupe: 0, droppedRateLimit: 0, droppedQueue: 0, droppedThrottled: 0, failed: 0,
});

function pauseMs(header) {
  const seconds = Number(header);
  return 1000 * (Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 300) : 60);
}

/** Each initialization owns its transport, counters, history, and outstanding requests. */
export function createDelivery(config) {
  const stats = emptyStats();
  const clock = config.clock ?? (() => performance.now());
  let pausedUntil = -Infinity;
  const recent = new Map();
  const starts = [];
  const pending = new Set();
  const waiters = new Set();

  function admit(stack, now) {
    for (const [hash, at] of recent) {
      if (now - at < config.dedupeWindowMs) break;
      recent.delete(hash);
    }
    while (starts.length && now - starts[0] >= minute) starts.shift();

    const key = config.dedupeWindowMs && createHash('sha256').update(stack.split('\n', 5).join('\n')).digest('hex');
    if (key && recent.has(key)) { stats.droppedDedupe++; return false; }
    if (starts.length >= config.maxEventsPerMinute) { stats.droppedRateLimit++; return false; }
    if (pending.size >= config.maxQueue) { stats.droppedQueue++; return false; }
    // Only accepted sends contribute history, so distinct dropped events cannot grow either collection.
    if (key) recent.set(key, now);
    starts.push(now);
    return true;
  }

  async function capture(error, extra) {
    try {
      const now = clock();
      if (now < pausedUntil) { stats.droppedThrottled++; return; }
      const event = makeEvent(error, config, extra);
      if (!admit(event.stackTrace, now)) return;
      const deadline = AbortSignal.timeout(config.timeoutMs);
      const controller = new AbortController();
      const cancel = () => controller.abort();
      pending.add(cancel);
      let release;
      const stopped = new Promise((resolve) => { release = () => resolve(false); });
      controller.signal.addEventListener('abort', release, { once: true });
      deadline.addEventListener('abort', cancel, { once: true });
      // Native deadlines are unref'ed. Bound the awaited send even for a transport with no live socket.
      const timer = setTimeout(cancel, config.timeoutMs);
      try {
        const send = Promise.resolve(config.fetch(config.endpoint + '/events', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + config.apiKey, 'content-type': 'application/json' },
          body: JSON.stringify(event),
          redirect: 'error',
          signal: controller.signal,
        })).then(async response => {
          if (response.status === 429 && !controller.signal.aborted) {
            const retry = pauseMs(response.headers?.get('Retry-After'));
            pausedUntil = Math.max(pausedUntil, clock() + retry);
          }
          const ok = response.ok;
          await response.body?.cancel();
          return ok;
        });
        if (await Promise.race([send, stopped])) stats.sent++;
        else stats.failed++;
      } finally {
        clearTimeout(timer);
        deadline.removeEventListener('abort', cancel);
        controller.signal.removeEventListener('abort', release);
        pending.delete(cancel);
        if (!pending.size) for (const finish of waiters) finish();
      }
    } catch {
      stats.failed++;
    }
  }

  function flush(timeoutMs) {
    if (!pending.size) return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(finish, timeoutMs);
      function finish() {
        clearTimeout(timer);
        waiters.delete(finish);
        resolve();
      }
      waiters.add(finish);
    });
  }

  function close() {
    for (const cancel of pending) cancel();
    for (const finish of waiters) finish();
    recent.clear();
    starts.length = 0;
  }
  return { capture, flush, close, stats };
}
