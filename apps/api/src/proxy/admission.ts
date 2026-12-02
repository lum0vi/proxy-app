import { setTimeout as delay } from 'node:timers/promises';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { queuedProxyRequests } from '../observability/metrics.js';
import { acquireLease } from './accounting.js';

// Bound memory independently of the shared database's execution/balance limits.
const pendingByKey = new Map<string, number>();
let pendingCount = 0, pendingBytes = 0;
const concurrencyError = (error: unknown): error is AppError => error instanceof AppError
  && ['KEY_CONCURRENCY_LIMIT', 'UPSTREAM_BUSY'].includes(error.code);

export async function acquireLeaseWithWait(hash: string, endpoint: string,
  body: Parameters<typeof acquireLease>[2], signal: AbortSignal) {
  signal.throwIfAborted();
  let busy: AppError;
  try { return await acquireLease(hash, endpoint, body); }
  catch (error) { if (!concurrencyError(error)) throw error; busy = error; }
  const waitMs = config.PROXY_CONCURRENCY_WAIT_MS;
  if (!waitMs || (pendingByKey.get(hash) ?? 0) >= 4 || pendingCount >= 128
    || pendingBytes + body.buffer.length > 32 * 1024 * 1024) throw busy;

  pendingByKey.set(hash, (pendingByKey.get(hash) ?? 0) + 1);
  pendingCount++; pendingBytes += body.buffer.length; queuedProxyRequests.inc();
  const deadline = performance.now() + waitMs;
  let interval = 75;
  try {
    while (performance.now() < deadline) {
      // No transaction, provider request or balance reservation is held while waiting.
      await delay(Math.max(1, Math.min(interval + Math.random() * 50, deadline - performance.now())), undefined, { signal });
      interval = Math.min(500, interval * 2);
      signal.throwIfAborted();
      try { return await acquireLease(hash, endpoint, body); }
      catch (error) { if (!concurrencyError(error)) throw error; busy = error; }
    }
    throw busy;
  } finally {
    const remaining = (pendingByKey.get(hash) ?? 1) - 1;
    if (remaining) pendingByKey.set(hash, remaining); else pendingByKey.delete(hash);
    pendingCount--; pendingBytes -= body.buffer.length; queuedProxyRequests.dec();
  }
}
