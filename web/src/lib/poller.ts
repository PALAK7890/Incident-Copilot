import { ApiError } from './api';

interface PollOptions {
  intervalMs?: number;
  maxBackoffMs?: number;
  immediate?: boolean;
  onError?: (error: unknown, delayMs: number) => void;
}

export function createPoller(fn: () => Promise<unknown>, {
  intervalMs = 15000, maxBackoffMs = 120000, immediate = false, onError,
}: PollOptions = {}) {
  let backoff = intervalMs;
  let retryAt = 0;
  let delay = intervalMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false, running = false, rerun = false;
  const visible = () => document.visibilityState !== 'hidden';
  function schedule() {
    if (!stopped && visible()) timer = setTimeout(run, delay);
  }
  async function run() {
    if (stopped || !visible()) return;
    if (running) { rerun = true; return; }
    if (Date.now() < retryAt) {
      timer = setTimeout(run, retryAt - Date.now());
      return;
    }
    running = true;
    try { await fn(); delay = backoff = intervalMs; retryAt = 0; }
    catch (error) {
      backoff = Math.min(backoff * 2, maxBackoffMs);
      const limited = error instanceof ApiError && error.code === 'rate_limited';
      const hint = limited ? (error.retryAfterSeconds ?? 0) * 1000 : 0;
      delay = Math.min(maxBackoffMs, Math.max(backoff, hint));
      retryAt = limited ? Date.now() + delay : 0;
      if (!stopped) onError?.(error, delay);
    }
    finally {
      running = false;
      if (rerun && !stopped && visible()) { rerun = false; void run(); }
      else schedule();
    }
  }
  function visibility() {
    clearTimeout(timer);
    rerun = false;
    if (visible()) void run();
  }
  document.addEventListener('visibilitychange', visibility);
  if (immediate) void run();
  else schedule();
  return {refresh:visibility,stop() {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', visibility);
  }};
}
