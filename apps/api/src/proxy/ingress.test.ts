import { request as httpRequest } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { proxyAdmissionBodyBytes, proxyAdmissionSlots, queuedProxyRequests } from '../observability/metrics.js';
import { installModelIngress } from './ingress.js';

const defaults = {
  PROXY_MAX_ACTIVE_REQUESTS: 2, PROXY_ACTIVE_BODY_BYTES: 24,
  PROXY_MAX_QUEUED_REQUESTS: 4, PROXY_QUEUED_BODY_BYTES: 16,
  PROXY_MAX_BODY_BYTES: 24, PROXY_CONCURRENCY_WAIT_MS: 500,
  PROXY_REQUESTS_PER_SECOND: 100, PROXY_BODY_BYTES_PER_SECOND: 25 * 1024 * 1024, PROXY_BODY_TIMEOUT_MS: 3000,
};
const values = async () => {
  const [slots, queue, bytes] = await Promise.all([proxyAdmissionSlots.get(), queuedProxyRequests.get(), proxyAdmissionBodyBytes.get()]);
  return [slots.values[0]?.value, queue.values[0]?.value,
    bytes.values.find(v => v.labels.state === 'active')?.value, bytes.values.find(v => v.labels.state === 'queued')?.value];
};
async function until(expected: number[]) {
  let actual = await values();
  for (let i = 0; i < 100 && actual.some((value, j) => value !== expected[j]); i++) {
    await delay(5);
    actual = await values();
  }
  expect(actual).toEqual(expected);
}

describe('global model ingress over HTTP', () => {
  let app: FastifyInstance | undefined;
  const held = new Map<string, () => void>();
  const parsed: string[] = [];

  async function fixture(overrides: Partial<typeof defaults> = {}) {
    app = Fastify();
    const saved = Object.fromEntries(Object.keys(defaults).map(key => [key, config[key as keyof typeof defaults]]));
    try {
      Object.assign(config, defaults, overrides);
      installModelIngress(app);
    } finally { Object.assign(config, saved); }
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) return reply.code(error.statusCode).send({ code: error.code });
      return reply.send(error);
    });
    const parse = app.getDefaultJsonParser('error', 'error');
    app.removeContentTypeParser('application/json');
    app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
      const json = body.toString();
      parsed.push(json);
      parse(request, json, done);
    });
    for (const route of ['/v1/responses', '/v1beta/models/example:generateContent', '/v1/videos']) {
      app.post(route, { bodyLimit: overrides.PROXY_MAX_BODY_BYTES ?? defaults.PROXY_MAX_BODY_BYTES }, async request => {
        const body = request.body as string;
        if (body.startsWith('hold')) await new Promise<void>(resolve => { held.set(body, resolve); });
        return { body };
      });
    }
    app.get('/v1/models', async () => []);
    app.get('/v1/videos/:id/content', async () => []);
    app.get('/api/keys/summary', async () => []);
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const post = (body: string, signal?: AbortSignal) => fetch(origin + '/v1/responses', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: signal ?? null,
    });
    function upload(headers: Record<string, string>) {
      const upload = httpRequest(origin + '/v1/responses', { method: 'POST', headers: { 'content-type': 'application/json', ...headers } });
      const response = new Promise<{ status: number | undefined; code: string }>((resolve, reject) => {
        upload.once('response', async incoming => {
          try {
            let body = '';
            for await (const chunk of incoming) body += chunk;
            resolve({ status: incoming.statusCode, code: JSON.parse(body).code });
          } catch (error) { reject(error); }
        });
        upload.once('error', reject);
      });
      return { upload, response };
    }
    return { origin, post, upload };
  }

  afterEach(async () => {
    for (const finish of held.values()) finish();
    app?.server.closeAllConnections();
    await app?.close();
    held.clear();
    parsed.length = 0;
  });

  it('queues raw bodies on byte pressure, promotes without double accounting and rejects overflow', async () => {
    const { post } = await fixture();
    const first = post('hold________________');
    await until([1, 0, 22, 0]);
    const second = post('hold______');
    await until([1, 1, 22, 12]);
    const third = post('ok');
    await until([1, 2, 22, 16]);
    const overflow = await post('x');
    expect(overflow.status).toBe(429);
    expect(await overflow.json()).toEqual({ code: 'AI_QUEUE_FULL' });
    expect(parsed).toEqual(['"hold________________"']);
    held.get('hold________________')!();
    await first;
    await third;
    await until([1, 0, 12, 0]);
    held.get('hold______')!();
    await second;
    await until([0, 0, 0, 0]);
  });

  it('queues on slot pressure, frees cancelled requests and times out an unfinished queued upload', async () => {
    const { post, upload } = await fixture({ PROXY_MAX_ACTIVE_REQUESTS: 1, PROXY_MAX_QUEUED_REQUESTS: 1 });
    const first = post('hold');
    await until([1, 0, 6, 0]);
    const cancel = new AbortController();
    const waiting = post('wait', cancel.signal).catch(() => undefined);
    await until([1, 1, 6, 6]);
    expect(await (await post('full')).json()).toEqual({ code: 'AI_QUEUE_FULL' });
    cancel.abort();
    await waiting;
    await until([1, 0, 6, 0]);
    const slow = upload({ 'content-length': '8' });
    slow.upload.write('"');
    expect(await slow.response).toEqual({ status: 429, code: 'AI_QUEUE_TIMEOUT' });
    expect(parsed).toEqual(['"hold"']);
    await until([1, 0, 6, 0]);
    held.get('hold')!();
    await first;
    await until([0, 0, 0, 0]);
  });

  it('rejects large declared and chunked bodies and frees a stalled active upload', async () => {
    const { post, upload } = await fixture({ PROXY_BODY_TIMEOUT_MS: 200 });
    const declared = upload({ 'content-length': '25' });
    declared.upload.flushHeaders();
    expect(await declared.response).toEqual({ status: 413, code: 'AI_BODY_TOO_LARGE' });
    const chunked = upload({ 'transfer-encoding': 'chunked' });
    chunked.upload.end('x'.repeat(25));
    expect(await chunked.response).toEqual({ status: 413, code: 'AI_BODY_TOO_LARGE' });
    const stalled = upload({ 'content-length': '8' });
    stalled.upload.write('"');
    expect(await stalled.response).toEqual({ status: 408, code: 'AI_UPLOAD_TIMEOUT' });
    await until([0, 0, 0, 0]);
    expect((await post('ok')).status).toBe(200);
  });

  it('applies one rolling RPS limit across model routes while leaving control requests unaffected', async () => {
    const { origin, post } = await fixture({ PROXY_REQUESTS_PER_SECOND: 2 });
    expect((await fetch(origin + '/v1/models')).status).toBe(200);
    expect((await fetch(origin + '/v1beta/models/example:generateContent', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '"ok"',
    })).status).toBe(200);
    const rejected = await post('excess');
    expect(rejected.status).toBe(429);
    expect(await rejected.json()).toEqual({ code: 'AI_RATE_LIMIT' });
    expect((await fetch(origin + '/v1/videos/fixture/content')).status).toBe(429);
    expect((await fetch(origin + '/api/keys/summary')).status).toBe(200);
    expect(parsed).toEqual(['"ok"']);
    await until([0, 0, 0, 0]);
  });

  it('reserves the same slot and body budget for video submissions as for text inference', async () => {
    const { origin, post } = await fixture({ PROXY_MAX_ACTIVE_REQUESTS: 1 });
    const first = post('hold');
    await until([1, 0, 6, 0]);
    const video = fetch(origin + '/v1/videos', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '"video"',
    });
    await until([1, 1, 6, 7]);
    expect(parsed).not.toContain('"video"');
    held.get('hold')!();
    expect((await first).status).toBe(200);
    expect((await video).status).toBe(200);
    await until([0, 0, 0, 0]);
  });

  it('paces aggregate upload bytes across simultaneous requests', async () => {
    const { post } = await fixture({ PROXY_ACTIVE_BODY_BYTES: 128 * 1024, PROXY_MAX_BODY_BYTES: 64 * 1024,
      PROXY_BODY_BYTES_PER_SECOND: 64 * 1024 });
    const payload = 'a'.repeat(64 * 1024 - 2);
    const started = performance.now();
    const responses = await Promise.all([post(payload), post(payload)]);
    expect(responses.map(r => r.status)).toEqual([200, 200]);
    expect(performance.now() - started).toBeGreaterThan(1700);
    await until([0, 0, 0, 0]);
  });
});
