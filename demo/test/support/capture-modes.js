// A real unhandled rejection belongs in a separate process from the node:test runner.
import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { close, flush } from 'incident-copilot-sdk';
import { createApp } from '../../src/app.js';
import { listen } from './listen.js';

const captured = {};
for (const bug of ['null-deref', 'bad-json', 'not-a-function', 'async-reject']) {
  const events = [];
  const app = createApp({ bug, sdkConfig: {
    apiKey: randomUUID(), endpoint: 'https://example.invalid', release: 'demo-test',
    fetch: async (_url, req) => { events.push(JSON.parse(req.body)); return { ok: true }; },
  } });
  const { base, stop } = await listen(app);
  try {
    const refund = bug === 'async-reject';
    const response = await fetch(base + (refund ? '/refunds/1' : '/orders/1'), { method: refund ? 'POST' : 'GET' });
    await response.json();
    await setImmediate();
    await flush();
    captured[bug] = { status: response.status, events };
  } finally {
    close();
    await stop();
  }
}
process.stdout.write(JSON.stringify(captured));
