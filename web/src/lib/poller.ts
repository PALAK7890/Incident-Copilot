export function createPoller(fn: () => Promise<unknown>, {intervalMs = 15000, maxBackoffMs = 120000, immediate = false} = {}) {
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
    running = true;
    try { await fn(); delay = intervalMs; }
    catch { delay = Math.min(delay * 2, maxBackoffMs); }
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
  return {stop() {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', visibility);
  }};
}
