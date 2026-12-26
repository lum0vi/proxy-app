import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../config.js';
import { keyQueueSize } from '../observability/metrics.js';
import { enterKeyQueue } from './key-queue.js';

const saved = { PROXY_CONCURRENCY_WAIT_MS: config.PROXY_CONCURRENCY_WAIT_MS, PROXY_KEY_QUEUE_LIMIT: config.PROXY_KEY_QUEUE_LIMIT };
const enter = (key = 'a', abort = new AbortController(), bytes = 1024) => enterKeyQueue(key, 1, bytes, abort.signal);
describe('short per-key queue', () => {
  afterEach(() => { Object.assign(config, saved); vi.useRealTimers(); });
  it('limits each key independently, removes aborted requests and grants the next slot in FIFO order', async () => {
    Object.assign(config, { PROXY_CONCURRENCY_WAIT_MS: 500, PROXY_KEY_QUEUE_LIMIT: 2 });
    const first = await enter();
    const abort = new AbortController();
    const second = enter('a', abort);
    const third = enter();
    await expect(enter()).rejects.toMatchObject({code: 'KEY_CONCURRENCY_LIMIT'});
    const separate = await enter('b');
    separate();
    abort.abort();
    await expect(second).rejects.toMatchObject({name:'AbortError'});
    const order: number[] = [];
    const fourth = enter().then(release => { order.push(4); release(); });
    first(); first();
    const release = await third;
    order.push(3);
    release();
    await fourth;
    expect(order).toEqual([3,4]);
    expect((await keyQueueSize.get()).values[0]?.value).toBe(0);
  });
  it('expires waiters, rejects large bodies immediately and does not recycle an occupied slot', async () => {
    vi.useFakeTimers();
    Object.assign(config, { PROXY_CONCURRENCY_WAIT_MS: 25 });
    const release = await enter();
    await expect(enter('a', undefined, 1024 * 1024)).rejects.toMatchObject({statusCode:429});
    const pending = expect(enter()).rejects.toMatchObject({statusCode:429});
    await vi.advanceTimersByTimeAsync(26);
    await pending;
    Object.assign(config, { PROXY_KEY_QUEUE_LIMIT: 0 });
    await expect(enter()).rejects.toMatchObject({statusCode:429});
    release();
    (await enter())();
  });
});
