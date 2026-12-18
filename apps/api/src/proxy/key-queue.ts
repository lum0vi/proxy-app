import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { keyQueueSize, keyQueueEvents } from '../observability/metrics.js';

type Waiter = { grant(): void };
type Gate = { active: number; waiting: Set<Waiter> };
const gates = new Map<string, Gate>();
let queued = 0;
const full = () => new AppError(429, 'KEY_CONCURRENCY_LIMIT', 'API key concurrency limit reached. Retry shortly');

// Smooth small bursts before taking any DB locks. The ingress byte budget stays
// reserved, PostgreSQL still enforces the real limit across API replicas.
export async function enterKeyQueue(keyId: string, limit: number, bytes: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const gate = gates.get(keyId) ?? { active: 0, waiting: new Set<Waiter>() };
  if (gate.active >= limit || gate.waiting.size) {
    const cap = Math.min(config.PROXY_MAX_QUEUED_REQUESTS, Math.floor(config.PROXY_MAX_ACTIVE_REQUESTS / 4));
    if (queued >= cap || gate.waiting.size >= config.PROXY_KEY_QUEUE_LIMIT || !config.PROXY_CONCURRENCY_WAIT_MS || bytes > 256 * 1024) {
      keyQueueEvents.inc({ outcome: 'full' });
      throw full();
    }
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        if (!gate.waiting.delete(waiter)) return;
        queued--;
        keyQueueSize.dec();
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
      };
      const abort = () => { cleanup(); keyQueueEvents.inc({ outcome: 'cancelled' }); reject(signal.reason); };
      const timer = setTimeout(() => {
        cleanup();
        keyQueueEvents.inc({ outcome: 'expired' });
        reject(full());
      }, config.PROXY_CONCURRENCY_WAIT_MS);
      const waiter: Waiter = { grant() {
        cleanup();
        gate.active++;
        keyQueueEvents.inc({ outcome: 'granted' });
        resolve();
      } };
      gate.waiting.add(waiter);
      queued++;
      keyQueueSize.inc();
      signal.addEventListener('abort', abort, { once: true });
    });
  } else {
    gates.set(keyId, gate);
    gate.active++;
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    gate.active--;
    const next = gate.waiting.values().next().value;
    if (next) next.grant();
    else if (!gate.active) gates.delete(keyId);
  };
}
