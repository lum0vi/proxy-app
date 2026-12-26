import { randomUUID } from 'node:crypto';
import { readFile, statfs } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { identity, keyCount, models } from './fixtures.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5sAAAAASUVORK5CYII=';
const accounting = { active: 0, started_total: 0, completed_total: 0, cancelled_total: 0, failed_total: 0 };
const jobs = new Map();
const outputWord = ' test';
const ssePadding = Buffer.alloc(64 * 1024, 97);

async function holdSse(reply, gradual) {
  const controller = new AbortController();
  const close = () => controller.abort();
  reply.once('close', close);
  accounting.started_total++;
  accounting.active++;
  const mib = 1024 * 1024;
  try {
    reply.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    const write = async bytes => {
      if (!reply.write(bytes)) await once(reply, 'drain', { signal: controller.signal });
    };
    const pad = async size => {
      for (let offset = 0; offset < size; offset += ssePadding.length) {
        await write(ssePadding.subarray(0, Math.min(size - offset, ssePadding.length)));
      }
    };
    await write('data: ');
    await pad((gradual ? 15 : 16) * mib - 6);
    if (gradual) {
      await sleep(34_000, undefined, { signal: controller.signal });
      await pad(mib);
    }
    // Keep the frame incomplete. No synthetic large response accumulates in k6.
    await once(controller.signal, 'abort', { signal: controller.signal });
  } catch (error) {
    if (!controller.signal.aborted) { accounting.failed_total++; reply.destroy(error); }
  } finally {
    if (controller.signal.aborted) accounting.cancelled_total++;
    accounting.active--;
    reply.off('close', close);
  }
}

function json(reply, body, status = 200) {
  reply.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

async function read(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 33 * 1024 * 1024) throw new Error('Synthetic request exceeds the mock buffer');
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks);
  if (request.headers['content-type']?.startsWith('multipart/form-data;')) {
    const form = await new Response(buffer, { headers: { 'content-type': request.headers['content-type'] } }).formData();
    return Object.fromEntries(form);
  }
  return JSON.parse(buffer.toString('utf8'));
}

async function drainSyntheticBody(request) {
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 33 * 1024 * 1024) throw new Error('Synthetic request exceeds the mock buffer');
  }
  if (bytes !== Number(request.headers['content-length'])) throw new Error('Incomplete synthetic upload');
  return { model: models.OPENAI, stream: true, max_output_tokens: 32, bodyProbeBytes: bytes };
}

function workload(userAgent, body) {
  const match = /\bksapi-load\/(\d{1,6})\/(\d{1,6})\/(\d{1,3})\/(\d{1,4})\b/.exec(userAgent ?? '');
  const [, duration = '1500', first = '100', count = '8', width = '8'] = match ?? [];
  // The fixture uses exactly one " test" unit per synthetic input token.
  const text = body.input?.[0]?.content ?? body.messages?.[0]?.content
    ?? body.contents?.[0]?.parts?.[0]?.text ?? body.generateContentRequest?.contents?.[0]?.parts?.[0]?.text ?? '';
  const input = body.bodyProbeBytes ? Math.ceil(body.bodyProbeBytes / outputWord.length)
    : typeof text === 'string' ? Math.ceil(text.length / outputWord.length) : 1;
  const frames = Math.min(256, Math.max(2, Number(count)));
  const outputLimit = body.max_output_tokens ?? body.max_completion_tokens ?? body.max_tokens
    ?? body.generationConfig?.maxOutputTokens ?? 4096;
  const words = Math.min(512, Math.max(1, Number(width)), Math.max(1, Math.floor(outputLimit / frames)));
  return { input, frames, delta: outputWord.repeat(words), output: words * frames,
    duration: Math.min(300_000, Number(duration)), first: Math.min(Number(duration), Number(first)) };
}

function formats(protocol, model, input, output) {
  const id = `mock-${randomUUID()}`;
  const openai = { input_tokens: input, output_tokens: output, total_tokens: input + output };
  const chat = { prompt_tokens: input, completion_tokens: output, total_tokens: input + output };
  const anthropic = { input_tokens: input, output_tokens: output };
  const gemini = { promptTokenCount: input, candidatesTokenCount: output, totalTokenCount: input + output };
  const candidates = (text, finish) => [{ index: 0,
    ...(text && { content: { role: 'model', parts: [{ text }] } }), ...(finish && { finishReason: 'STOP' }) }];
  const message = (text, usage) => ({ id, model, type: 'message', role: 'assistant',
    content: text ? [{ type: 'text', text }] : [], stop_reason: text ? 'end_turn' : null, usage });
  const response = text => ({ id, object: 'response', model, status: 'completed', usage: openai,
    output: text ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] : [] });
  switch (protocol) {
    case 'OPENAI':
      return {
        start: [], delta: text => ({ type: 'response.output_text.delta', delta: text }),
        end: [{ type: 'response.completed', response: response() }], json: response,
      };
    case 'OPENAI_CHAT':
      return {
        start: [], delta: text => ({ id, model, choices: [{ index: 0, delta: { content: text } }] }),
        end: [{ id, model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }, { id, model, choices: [], usage: chat }, '[DONE]'],
        json: text => ({ id, model, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: chat }),
      };
    case 'ANTHROPIC':
      return {
        start: [{ type: 'message_start', message: message('', { ...anthropic, output_tokens: 0 }) },
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        delta: text => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
        end: [{ type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: output } }, { type: 'message_stop' }],
        json: text => message(text, anthropic),
      };
    default:
      return {
        start: [], delta: text => ({ candidates: candidates(text, false) }),
        end: [{ candidates: candidates('', true), usageMetadata: gemini }],
        json: text => ({ candidates: candidates(text, true), usageMetadata: gemini }),
      };
  }
}

async function generate(request, reply, body, protocol, model, streaming) {
  const profile = workload(request.headers['user-agent'], body);
  const formatter = formats(protocol, model, profile.input, profile.output);
  const controller = new AbortController();
  const { signal } = controller;
  const close = () => controller.abort();
  reply.once('close', close);
  accounting.started_total++;
  accounting.active++;
  try {
    if (streaming) {
      await sleep(profile.first, undefined, { signal });
      reply.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' });
      async function event(value) {
        const type = value.type;
        const frame = `${type ? `event: ${type}\n` : ''}data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`;
        if (!reply.write(frame)) await once(reply, 'drain', { signal });
      }
      for (const value of formatter.start) await event(value);
      for (let index = 0; index < profile.frames; index++) {
        if (index) await sleep((profile.duration - profile.first) / (profile.frames - 1), undefined, { signal });
        await event(formatter.delta(profile.delta));
      }
      for (const value of formatter.end) await event(value);
      reply.end();
    } else {
      await sleep(profile.duration, undefined, { signal });
      json(reply, formatter.json(profile.delta.repeat(profile.frames)));
    }
    accounting.completed_total++;
  } catch (error) {
    if (signal.aborted) accounting.cancelled_total++;
    else { accounting.failed_total++; reply.destroy(error); }
  } finally {
    accounting.active--;
    reply.off('close', close);
  }
}

async function handle(request, reply) {
  const { pathname, searchParams } = new URL(request.url, 'http://mock');
  if (pathname === '/identity') return json(reply, { service: identity, keyCount });
  if (pathname === '/body-safety') {
    try {
      const [memory, cpu] = await Promise.all([readFile('/load-host-meminfo', 'utf8'), readFile('/load-host-stat', 'utf8')]);
      const total = Number(/^MemTotal:\s+(\d+)/m.exec(memory)?.[1]) * 1024;
      const available = Number(/^MemAvailable:\s+(\d+)/m.exec(memory)?.[1]) * 1024;
      const ticks = cpu.split('\n', 1)[0].trim().split(/\s+/).slice(1, 9).map(Number);
      if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(available) || ticks.length !== 8) throw new Error('Invalid proc sample');
      return json(reply, { total, available, floor: Math.max(2 * 1024 ** 3, total / 4),
        cpuTotal: ticks.reduce((sum, tick) => sum + tick, 0), cpuIdle: ticks[3] + ticks[4] });
    } catch {
      return json(reply, { error: 'Body-profile host metrics unavailable' }, 503);
    }
  }
  if (pathname === '/metrics') {
    const metrics = Object.entries(accounting).map(([name, value]) => `ksapi_load_mock_${name} ${value}\n`);
    metrics.push(`ksapi_load_body_mock_rss_bytes ${process.memoryUsage.rss()}\n`);
    const disk = await statfs('/');
    metrics.push(`ksapi_load_docker_available_bytes ${disk.bavail * disk.bsize}\n`,
      `ksapi_load_docker_total_bytes ${disk.blocks * disk.bsize}\n`);
    return reply.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' }).end(metrics.join(''));
  }
  if (pathname === '/rates') return json(reply, { tether: { usd: 1, rub: 100 } });
  if (pathname === '/nowpayments/payment' && request.method === 'POST') {
    if (request.headers['x-api-key'] !== 'ksapi-load-only-checkout') return json(reply, {}, 401);
    const body = await read(request);
    const id = BigInt(`0x${body.order_id.replaceAll('-', '').slice(-27)}`).toString();
    return json(reply, { payment_id: id, payin_extra_id: id, pay_address: 'synthetic-no-wallet',
      pay_amount: body.pay_amount, pay_currency: body.pay_currency });
  }

  const key = request.headers.authorization?.replace(/^Bearer /, '') ?? request.headers['x-goog-api-key'];
  if (!key?.startsWith('load-upstream-')) return json(reply, { error: { message: 'Synthetic credentials only' } }, 401);
  if (pathname === '/v1/models') return json(reply, { data: Object.values(models).map(id => ({ id })) });
  if (pathname === '/v1beta/models') return json(reply, { models: [{ name: `models/${models.GEMINI}` }] });

  const video = /^\/v1\/videos\/(mock-[\w-]+)(\/content)?$/.exec(pathname);
  if (request.method === 'GET' && video) {
    const now = Date.now();
    const job = jobs.get(video[1]);
    if (!job || job.expires_at * 1000 <= now) return json(reply, {}, 404);
    if (video[2] && now >= job.ready) {
      if (searchParams.get('variant') !== 'video') {
        return reply.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from(png, 'base64'));
      }
      return reply.writeHead(200, { 'content-type': 'application/octet-stream' }).end('synthetic-video-bytes');
    }
    return json(reply, { ...job, status: now >= job.ready ? 'completed' : 'in_progress' });
  }
  if (request.method !== 'POST') return json(reply, {}, 404);
  const body = pathname === '/v1/responses' && request.headers['user-agent']?.endsWith(' ksapi-load-body')
    ? await drainSyntheticBody(request) : await read(request);
  if (pathname === '/v1/images/generations' || pathname === '/v1/images/edits') {
    await sleep(workload(request.headers['user-agent'], body).duration);
    return json(reply, { created: Math.floor(Date.now() / 1000), data: Array.from({ length: body.n ?? 1 }, () => ({ b64_json: png })) });
  }
  if (pathname === '/v1/videos') {
    const now = Date.now();
    for (const [id, job] of jobs) if (job.expires_at * 1000 <= now) jobs.delete(id);
    const id = `mock-${randomUUID()}`;
    const job = { id, model: body.model, seconds: Number(body.seconds), ready: now + workload(request.headers['user-agent'], body).duration,
      expires_at: Math.floor(now / 1000) + 3600 };
    jobs.set(id, job);
    return json(reply, { ...job, status: 'queued' });
  }

  const gemini = /^\/v1beta\/models\/([\w.-]+):(streamGenerateContent|generateContent|countTokens)$/.exec(pathname);
  if (gemini?.[2] === 'countTokens' || pathname === '/v1/messages/count_tokens') {
    const { input } = workload(request.headers['user-agent'], body);
    return json(reply, gemini ? { totalTokens: input } : { input_tokens: input });
  }
  if (pathname === '/v1/responses/compact') {
    const { input, output } = workload(request.headers['user-agent'], body);
    return json(reply, { id: 'mock-compact', object: 'response.compaction', output: [{ type: 'compaction', encrypted_content: 'synthetic' }],
      usage: { input_tokens: input, output_tokens: output } });
  }
  const protocol = gemini ? 'GEMINI' : {
    '/v1/messages': 'ANTHROPIC', '/v1/chat/completions': 'OPENAI_CHAT', '/v1/responses': 'OPENAI',
  }[pathname];
  if (!protocol || (gemini?.[1] ?? body.model) !== models[protocol]) return json(reply, {}, 404);
  const sseBudget = /^ksapi-sse-budget\/(fill|top-up)$/.exec(request.headers['user-agent'] ?? '');
  if (pathname === '/v1/responses' && body.stream === true && sseBudget) return holdSse(reply, sseBudget[1] === 'top-up');
  await generate(request, reply, body, protocol, models[protocol], gemini ? gemini[2] === 'streamGenerateContent' : body.stream === true);
}

createServer((request, reply) => {
  handle(request, reply).catch(() => {
    if (!reply.headersSent && !reply.destroyed) json(reply, { error: { message: 'Malformed synthetic request' } }, 400);
    else reply.destroy();
  });
}).listen(8081, process.env.KSAPI_LOAD_MOCK_BIND ?? '0.0.0.0');
