import { identity, keyFor, models, url } from './fixtures.mjs';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

const samples = Number(process.argv[2] ?? 10);
if (!Number.isInteger(samples) || samples < 1 || samples > 600) throw new Error('Sample count must be 1–600');
const response = await fetch(`${url}/__ksapi_load/identity`, { redirect: 'error', signal: AbortSignal.timeout(6000) });
if (!response.ok || (await response.json()).service !== identity) throw new Error('Isolated load lab identity mismatch');

for (let index = 0; index < samples; index++) {
  const started = performance.now();
  const response = await fetch(`${url}/v1/responses`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: `Bearer ${keyFor(2047)}`, 'Content-Type': 'application/json',
      'User-Agent': 'ksapi-load/2000/150/8/8', 'X-Load-Client-IP': '198.18.250.1',
    },
    body: JSON.stringify({ model: models.OPENAI, input: [{ role: 'user', content: ' test'.repeat(1024) }],
      stream: true, max_output_tokens: 4096 }),
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) {
    await response.body?.cancel();
    throw new Error(`Expected SSE, received HTTP ${response.status}`);
  }
  const headers = performance.now() - started;
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let first = null;
  let pending = '';
  const cancel = process.argv[3] === 'cancel';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      const frames = pending.split(/\r?\n\r?\n/);
      pending = frames.pop() ?? '';
      if (first === null && frames.some(frame => frame.includes('event: response.output_text.delta'))) {
        first = performance.now() - started;
        if (cancel) break;
      }
    }
  } finally {
    await reader.cancel();
  }
  if (first === null) throw new Error('The gateway returned no complete text SSE frame');
  console.log(JSON.stringify({ utc: new Date().toISOString(), headers_ms: Math.round(headers),
    first_sse_text_ms: Math.round(first), cancelled_after_first_frame: cancel }));
  if (index + 1 < samples) await sleep(2000);
}
