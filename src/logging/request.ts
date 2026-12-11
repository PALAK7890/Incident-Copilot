import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { RequestHandler, Response } from 'express';
import { logLevel } from '../config/operations.js';
import { redactSecrets } from '../redact.js';

export interface RequestLogOptions {
  level?: 'info' | 'silent';
  sink?: (line: string) => void;
  monotonicNow?: () => number;
  now?: () => Date;
}

const requestIdPattern = /^[A-Za-z0-9._-]{8,64}$/;
const errorNames = new Set(['Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError']);

export function requestLogger({
  level = logLevel(), sink = line => process.stdout.write(line + '\n'),
  monotonicNow = () => performance.now(), now = () => new Date(),
}: RequestLogOptions = {}) {
  const middleware: RequestHandler = (req, res, next) => {
    const candidate = req.get('X-Request-Id');
    const requestId = candidate && requestIdPattern.test(candidate) && redactSecrets(candidate) === candidate
      ? candidate : randomUUID();
    res.locals.requestId = requestId;
    res.set('X-Request-Id', requestId);
    if (level === 'info') {
      const start = monotonicNow();
      res.once('finish', () => {
        // Routes are registered with their full template. baseUrl and originalUrl can contain client data.
        const route = typeof req.route?.path === 'string' ? req.route.path : 'unmatched';
        sink(JSON.stringify({
          ts: now().toISOString(), level: 'info', msg: 'request', requestId, method: req.method, route,
          status: res.statusCode, durationMs: Math.max(0, Math.floor(monotonicNow() - start)),
          projectId: res.locals.projectId,
        }));
      });
    }
    next();
  };

  function unhandled(error: unknown, res: Response) {
    if (level === 'silent') return;
    const errorName = error instanceof Error && errorNames.has(error.name) ? error.name : 'Error';
    sink(JSON.stringify({level: 'error', msg: 'unhandled_error', requestId: res.locals.requestId, errorName}));
  }
  return {middleware, unhandled};
}
