import { AppError } from '../lib/errors.js';

export const ingressQuantum = 64 * 1024;
const burstBytes = 4 * ingressQuantum;
interface ByteWaiter {
  bytes: number;
  done: () => void;
}

export interface Limits {
  activeRequests: number;
  activeBytes: number;
  queuedRequests: number;
  queuedBytes: number;
  waitMs: number;
  requestsPerSecond: number;
  bytesPerSecond: number;
}

export interface ResourceUsage {
  activeRequests: number;
  activeBytes: number;
  queuedRequests: number;
  queuedBytes: number;
}

type Phase = 'active' | 'waiting' | 'released';
class Ticket {
  readonly stop = new AbortController();
  private resolveReady!: () => void;
  readonly ready = new Promise<void>(resolve => { this.resolveReady = resolve; });
  readonly deadline: number;
  timer?: NodeJS.Timeout;
  constructor(public bytes: number, public phase: Phase, waitMs: number) {
    this.deadline = performance.now() + waitMs;
    if (phase === 'active') this.notify();
  }
  notify() { this.resolveReady(); }
  cancel(error: AppError) {
    this.stop.abort(error);
    this.notify();
  }
}

export function bodyTooLarge() {
  return new AppError(413, 'AI_BODY_TOO_LARGE', 'Request body exceeds the allowed size');
}

export class Resources {
  private readonly waiting = new Set<Ticket>();
  private readonly arrivals: number[] = [];
  private readonly usage: ResourceUsage = { activeRequests: 0, activeBytes: 0, queuedRequests: 0, queuedBytes: 0 };
  private readonly uploads = new Set<ByteWaiter>();
  private bandwidthTimer?: NodeJS.Timeout;
  private tokens = 0;
  private lastRefill = performance.now();

  constructor(private readonly limits: Limits, private readonly report: (usage: ResourceUsage) => void = () => {}) {
    this.report(this.usage);
  }

  arrival() {
    const now = performance.now();
    while (this.arrivals.length && this.arrivals[0]! <= now - 1000) this.arrivals.shift();
    if (this.arrivals.length >= this.limits.requestsPerSecond) {
      throw new AppError(429, 'AI_RATE_LIMIT', 'Global AI request rate exceeded. Retry shortly');
    }
    this.arrivals.push(now);
  }

  reserve(bytes: number): Ticket {
    if (bytes > this.limits.activeBytes) throw bodyTooLarge();
    if (this.canActivate(bytes)) {
      const ticket = new Ticket(bytes, 'active', 0);
      this.usage.activeRequests++;
      this.usage.activeBytes += bytes;
      this.report(this.usage);
      return ticket;
    }
    if (!this.limits.waitMs || this.usage.queuedRequests >= this.limits.queuedRequests
      || this.usage.queuedBytes + bytes > this.limits.queuedBytes) {
      throw new AppError(429, 'AI_QUEUE_FULL', 'Global AI request queue is full. Retry shortly');
    }
    const ticket = new Ticket(bytes, 'waiting', this.limits.waitMs);
    this.waiting.add(ticket);
    this.usage.queuedRequests++;
    this.usage.queuedBytes += bytes;
    ticket.timer = setTimeout(() => this.expire(ticket), this.limits.waitMs);
    ticket.timer.unref();
    this.report(this.usage);
    return ticket;
  }

  shrink(ticket: Ticket, bytes: number) {
    if (ticket.phase === 'released' || bytes >= ticket.bytes) return;
    const field = ticket.phase === 'waiting' ? 'queuedBytes' : 'activeBytes';
    this.usage[field] -= ticket.bytes - bytes;
    ticket.bytes = bytes;
    this.promote();
  }

  release(ticket: Ticket) {
    if (ticket.phase === 'released') return;
    if (ticket.phase === 'waiting') this.removeWaiter(ticket);
    else {
      this.usage.activeRequests--;
      this.usage.activeBytes -= ticket.bytes;
    }
    ticket.phase = 'released';
    ticket.notify();
    this.promote();
  }

  async receive(bytes: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const cancel = () => {
        this.uploads.delete(waiter);
        reject(signal.reason);
        this.dispatchBytes();
      };
      const waiter: ByteWaiter = { bytes, done: () => {
        signal.removeEventListener('abort', cancel);
        resolve();
      } };
      signal.addEventListener('abort', cancel, { once: true });
      this.uploads.add(waiter);
      this.dispatchBytes();
    });
  }

  private dispatchBytes() {
    clearTimeout(this.bandwidthTimer);
    const now = performance.now();
    const bytesPerMs = this.limits.bytesPerSecond / 1000;
    this.tokens = Math.min(burstBytes, this.tokens + (now - this.lastRefill) * bytesPerMs);
    this.lastRefill = now;
    // Each upload has at most one outstanding quantum. Do not retain a
    // cancelled grant or let a busy uploader bypass existing waiters.
    for (const waiter of this.uploads) {
      if (waiter.bytes > this.tokens) {
        const wait = Math.ceil((waiter.bytes - this.tokens) / bytesPerMs);
        this.bandwidthTimer = setTimeout(() => this.dispatchBytes(), wait);
        break;
      }
      this.tokens -= waiter.bytes;
      this.uploads.delete(waiter);
      waiter.done();
    }
  }

  private canActivate(bytes: number) {
    return this.usage.activeRequests < this.limits.activeRequests
      && this.usage.activeBytes + bytes <= this.limits.activeBytes;
  }

  private removeWaiter(ticket: Ticket) {
    this.waiting.delete(ticket);
    clearTimeout(ticket.timer);
    this.usage.queuedRequests--;
    this.usage.queuedBytes -= ticket.bytes;
  }

  private expire(ticket: Ticket) {
    ticket.cancel(new AppError(429, 'AI_QUEUE_TIMEOUT', 'Timed out waiting for global AI resources'));
  }

  private promote() {
    for (const ticket of this.waiting) {
      if (ticket.deadline <= performance.now() && !ticket.stop.signal.aborted) this.expire(ticket);
      if (ticket.stop.signal.aborted) continue;
      if (!this.canActivate(ticket.bytes)) continue;
      // Both counters change synchronously before the parser can resume.
      this.removeWaiter(ticket);
      ticket.phase = 'active';
      this.usage.activeRequests++;
      this.usage.activeBytes += ticket.bytes;
      ticket.notify();
    }
    this.report(this.usage);
  }
}
