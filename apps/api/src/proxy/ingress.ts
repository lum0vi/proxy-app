import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { proxyAdmissionBodyBytes, proxyAdmissionRejections, proxyAdmissionSlots,
  proxyIngressBodyBytes, queuedProxyRequests } from '../observability/metrics.js';
import { bodyTooLarge, ingressQuantum, Resources } from './resources.js';

const isModelRoute = (url: string) => /^\/v1(?:beta)?\//.test(url);
const noBody = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);
const matchesModelRoute = (request: FastifyRequest) => isModelRoute(request.routeOptions.url ?? '');
const disconnected = () => new AppError(400, 'AI_UPLOAD_ABORTED', 'Client disconnected during the model request');
const uploadTimeout = () => new AppError(408, 'AI_UPLOAD_TIMEOUT', 'Timed out receiving the model request body');

async function readChunk(payload: Readable, signal: AbortSignal): Promise<Buffer | null> {
  for (;;) {
    signal.throwIfAborted();
    const chunk = payload.read() as Buffer | string | null;
    if (chunk !== null) return Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    if (payload.readableEnded) return null;
    if (payload.destroyed) throw payload.errored ?? disconnected();
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        payload.off('readable', ready).off('end', ready).off('close', ready).off('error', fail);
        signal.removeEventListener('abort', aborted);
      };
      const ready = () => { cleanup(); resolve(); };
      const fail = (error: unknown) => { cleanup(); reject(error); };
      const aborted = () => fail(signal.reason);
      payload.once('readable', ready).once('end', ready).once('close', ready).once('error', fail);
      signal.addEventListener('abort', aborted, { once: true });
    });
  }
}

function admissionLimits() {
  return {
    activeRequests: config.PROXY_MAX_ACTIVE_REQUESTS, activeBytes: config.PROXY_ACTIVE_BODY_BYTES,
    queuedRequests: config.PROXY_MAX_QUEUED_REQUESTS, queuedBytes: config.PROXY_QUEUED_BODY_BYTES,
    waitMs: config.PROXY_CONCURRENCY_WAIT_MS, requestsPerSecond: config.PROXY_REQUESTS_PER_SECOND,
    bytesPerSecond: config.PROXY_BODY_BYTES_PER_SECOND,
    maxBody: Math.min(config.PROXY_MAX_BODY_BYTES, config.PROXY_ACTIVE_BODY_BYTES),
    uploadTimeoutMs: config.PROXY_BODY_TIMEOUT_MS,
  };
}

export function installModelIngress(app: FastifyInstance) {
  let version = config;
  const limits = admissionLimits();
  const resources = new Resources(limits, usage => {
    proxyAdmissionSlots.set(usage.activeRequests);
    queuedProxyRequests.set(usage.queuedRequests);
    proxyAdmissionBodyBytes.set({ state: 'active' }, usage.activeBytes);
    proxyAdmissionBodyBytes.set({ state: 'queued' }, usage.queuedBytes);
  });
  const requests = new WeakMap<FastifyRequest, {
    ticket: ReturnType<Resources['reserve']>;
    release: () => void;
    receiving: boolean;
    handling: boolean;
    uploadTimeoutMs: number;
  }>();
  const admitted = new WeakSet<FastifyRequest>();

  app.addHook('onRequest', async (request, reply) => {
    if (!matchesModelRoute(request) && !(request.method === 'OPTIONS' && isModelRoute(request.url))) return;
    try {
      // Retain every existing ticket and reservation as limits change.
      if (version !== config) {
        version = config;
        Object.assign(limits, admissionLimits());
      }
      const { maxBody, uploadTimeoutMs } = limits;
      resources.arrival();
      const chunked = request.headers['transfer-encoding'] !== undefined;
      const bytes = chunked ? maxBody : Number(request.headers['content-length'] ?? 0);
      if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > maxBody) throw bodyTooLarge();
      if (noBody.has(request.method)) {
        if (bytes || chunked) throw new AppError(400, 'AI_BODY_NOT_ALLOWED', 'This method does not accept a request body');
        admitted.add(request);
        return;
      }

      const ticket = resources.reserve(bytes);
      const close = () => {
        ticket.cancel(disconnected());
        if (!state.receiving && !state.handling) release();
      };
      const release = () => {
        reply.raw.off('close', close);
        resources.release(ticket);
      };
      const state = { ticket, release, receiving: false, handling: false, uploadTimeoutMs };
      requests.set(request, state);
      admitted.add(request);
      reply.raw.once('close', close);
      if (reply.raw.destroyed) close();
    } catch (error) {
      reply.header('connection', 'close');
      throw error;
    }
  });

  app.addHook('preParsing', (request, _reply, payload, done) => {
    const admission = requests.get(request);
    if (!admission) return done(null, payload);
    const state = admission;
    const { ticket } = state;
    async function* receiveBody() {
      state.receiving = true;
      const queued: Buffer[] = [];
      const upload = new AbortController();
      const timer = setTimeout(() => upload.abort(uploadTimeout()), state.uploadTimeoutMs);
      timer.unref();
      const signal = AbortSignal.any([ticket.stop.signal, upload.signal]);
      const sourceError = (error: Error) => upload.abort(error);
      payload.on('error', sourceError);
      try {
        let received = 0;
        const reserved = ticket.bytes;
        for (let chunk = await readChunk(payload, signal); chunk !== null; chunk = await readChunk(payload, signal)) {
          received += chunk.length;
          if (received > reserved) throw bodyTooLarge();
          for (let offset = 0; offset < chunk.length; offset += ingressQuantum) {
            const part = chunk.subarray(offset, offset + ingressQuantum);
            await resources.receive(part.length, signal);
            signal.throwIfAborted();
            proxyIngressBodyBytes.inc(part.length);
            if (ticket.phase === 'waiting') queued.push(part);
            else {
              yield* queued;
              queued.length = 0;
              yield part;
            }
          }
        }
        clearTimeout(timer);
        resources.shrink(ticket, received);
        await ticket.ready;
        ticket.stop.signal.throwIfAborted();
        yield* queued;
      } finally {
        queued.length = 0;
        clearTimeout(timer);
        payload.off('error', sourceError);
        state.receiving = false;
        if (ticket.stop.signal.aborted) state.release();
      }
    }

    done(null, Readable.from(receiveBody(), { objectMode: false, highWaterMark: ingressQuantum }));
  });

  app.addHook('onRoute', route => {
    if (!isModelRoute(route.url)) return;
    const handler = route.handler;
    route.handler = async function (request, reply) {
      const state = requests.get(request);
      if (!state) {
        if (noBody.has(request.method) && admitted.has(request)) return handler.call(this, request, reply);
        throw new AppError(503, 'AI_ADMISSION_REQUIRED', 'Model request could not be admitted');
      }
      state.handling = true;
      try {
        // Fastify may skip the body parser for a bodyless POST.
        await state.ticket.ready;
        state.ticket.stop.signal.throwIfAborted();
        return await handler.call(this, request, reply);
      } finally {
        state.handling = false;
        request.body = undefined;
        state.release();
      }
    };
  });

  app.addHook('onError', async (request, reply, error) => {
    if (!matchesModelRoute(request) && !isModelRoute(request.url)) return;
    if (error instanceof AppError && error.code.startsWith('AI_')) {
      proxyAdmissionRejections.inc({ reason: error.code });
      if (error.statusCode !== 400) reply.header('connection', 'close');
    }
    const state = requests.get(request);
    if (state && !state.handling && !state.receiving) state.release();
  });

  app.addHook('onResponse', async (request) => {
    const state = requests.get(request);
    if (state && !state.handling && !state.receiving) state.release();
  });
}
