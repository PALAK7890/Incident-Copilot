export interface EventMetadata {
  release?: string;
  environment?: string;
  service?: string;
  dependencies?: string[];
}

export interface InitOptions extends EventMetadata {
  apiKey: string;
  endpoint: string;
  timeoutMs?: number;
  heartbeat?: boolean;
  clock?: () => number;
  dedupeWindowMs?: number;
  maxEventsPerMinute?: number;
  maxQueue?: number;
  fetch?: typeof globalThis.fetch;
  process?: {
    on(event: string, listener: (error: unknown) => void): unknown;
    removeListener(event: string, listener: (error: unknown) => void): unknown;
  };
  exit?: (code: number) => void;
}

export interface DeliveryStats {
  sent: number;
  droppedDedupe: number;
  droppedRateLimit: number;
  droppedQueue: number;
  droppedThrottled: number;
  failed: number;
}

export function init(options: InitOptions): void;
export function captureException(error: unknown, extra?: EventMetadata): Promise<void>;
export function expressErrorHandler(): (
  error: unknown, req: unknown, res: unknown, next: (error: unknown) => void
) => void;
export function flush(timeoutMs?: number): Promise<void>;
export function getStats(): DeliveryStats;
export function close(): void;
