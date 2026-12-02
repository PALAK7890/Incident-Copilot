type LlmErrorCode = 'unauthorized' | 'rate_limited' | 'bad_request' | 'unavailable' |
  'timeout' | 'http_error' | 'empty_response';

export class LlmError extends Error {
  constructor(readonly code: LlmErrorCode) {
    super(code);
    this.name = 'LlmError';
  }

  static fromStatus(status: number) {
    if (status === 401) return new LlmError('unauthorized');
    if (status === 429) return new LlmError('rate_limited');
    if (status === 400) return new LlmError('bad_request');
    if (status >= 500 && status <= 599) return new LlmError('unavailable');
    return new LlmError('http_error');
  }
}
