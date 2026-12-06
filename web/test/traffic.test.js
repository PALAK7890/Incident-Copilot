import {test, expect, vi} from 'vitest';
import {ApiError, createApiClient} from '../src/lib/api';
import {createPoller} from '../src/lib/poller';
import {connection} from './fixtures';

test('L33 rate limit errors read header then body and tolerate a missing retry interval', async () => {
  for (const [header, body, want] of [['5', {retryAfterSeconds:10}, 5], [null,{retryAfterSeconds:45},45],
    ['invalid',{retryAfterSeconds:22},22], [null,{},undefined], ['0',{retryAfterSeconds:-1},undefined]]) {
    const client = createApiClient({...connection, fetch:async () => Response.json(body,
      {status:429, headers:header === null ? {} : {'Retry-After':header}})});
    await expect(client.listIncidents()).rejects.toMatchObject({code:'rate_limited', retryAfterSeconds:want});
  }
  const client = createApiClient({...connection, fetch:async () => new Response('rate limited',{status:429})});
  await expect(client.getIncident('x')).rejects.toMatchObject({code:'rate_limited',retryAfterSeconds:undefined});
});
test('L34 polling honors larger retry hints, caps delays, and resets on success', async () => {
  vi.useFakeTimers();
  const fn = vi.fn().mockRejectedValueOnce(new ApiError('rate_limited', 90))
    .mockRejectedValueOnce(new ApiError('rate_limited', 9999)).mockResolvedValueOnce([])
    .mockRejectedValueOnce(new ApiError('rate_limited', 1)).mockResolvedValue([]);
  const poller = createPoller(fn, {immediate:true});
  try {
    await vi.advanceTimersByTimeAsync(0);
    document.dispatchEvent(new Event('visibilitychange'));
    for (const [i,ms] of [90000,120000,15000,30000].entries()) {
      await vi.advanceTimersByTimeAsync(ms - 1); expect(fn).toHaveBeenCalledTimes(i + 1);
      await vi.advanceTimersByTimeAsync(1); expect(fn).toHaveBeenCalledTimes(i + 2);
    }
  } finally { poller.stop(); vi.useRealTimers(); }
});
