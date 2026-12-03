import { execFileSync } from 'node:child_process';
import express from 'express';
import { init, expressErrorHandler } from 'incident-copilot-sdk';
import { getOrder } from './orders.js';
import { readPaymentConfig } from './config.js';
import { authorizePayment } from './payments.js';
import { queueRefund } from './refunds.js';

function currentRelease() {
  try {
    return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
}

export function createApp({ bug = process.env.DEMO_BUG, sdkConfig = {} } = {}) {
  init({
    apiKey: process.env.INCIDENT_COPILOT_KEY,
    endpoint: process.env.INCIDENT_COPILOT_ENDPOINT,
    release: sdkConfig.release ?? process.env.RELEASE ?? currentRelease(),
    environment: process.env.NODE_ENV,
    ...sdkConfig,
  });

  const app = express();
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/orders/:id', (req, res) => {
    const order = getOrder(req.params.id, bug === 'null-deref');
    if (bug === 'bad-json') readPaymentConfig();
    if (bug === 'not-a-function') authorizePayment(order);
    res.json(order);
  });
  app.post('/refunds/:id', (req, res) => {
    if (bug === 'async-reject') queueRefund();
    res.status(202).json({ orderId: req.params.id, status: 'accepted' });
  });
  app.use(expressErrorHandler());
  app.use((err, _req, res, _next) => res.status(500).json({ error: err.name }));
  return app;
}
