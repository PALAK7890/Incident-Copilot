import type { ErrorRequestHandler } from 'express';
import { EventEmitter } from 'node:events';
import { init, captureException, expressErrorHandler, flush, getStats, close, type DeliveryStats } from 'incident-copilot-sdk';

export async function useSdk(apiKey: string): Promise<ErrorRequestHandler> {
  init({ apiKey, endpoint: 'http://localhost:3000', process: new EventEmitter(), fetch, exit: () => {} });
  const middleware: ErrorRequestHandler = expressErrorHandler();
  await captureException(new TypeError('example'), { release: 'v1', environment: 'test' });
  await flush(100);
  const stats: DeliveryStats = getStats();
  const throttled: number = stats.droppedThrottled;
  void throttled;
  if (stats.sent) close();
  return middleware;
}
