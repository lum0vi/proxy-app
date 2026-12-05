import { AsyncLocalStorage } from 'node:async_hooks';
import { subscribe } from 'node:diagnostics_channel';
import { readdir, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Transform } from 'node:stream';
import { getHeapStatistics } from 'node:v8';

const phases = ['receiving', 'parse', 'parsed', 'transform', 'admission', 'waiting', 'sending', 'upstream_response'];
const fields = ['rss', 'heapUsed', 'external', 'arrayBuffers'];
const memoryNames = { rss: 'rss', heapUsed: 'heap_used', external: 'external', arrayBuffers: 'array_buffers' };
const requests = new WeakMap();
const upstream = new WeakMap();
const apiSpools = new Map();
const context = new AsyncLocalStorage();
const spoolMode = process.env.KSAPI_LOAD_BODY_SPOOL === '1';
const boot = performance.timeOrigin;
const heapLimit = getHeapStatistics().heap_size_limit;
const loop = monitorEventLoopDelay({ resolution: 10 });
loop.enable();
let eventLoopPeakMs = 0;
let apiCpuPeakCores = 0;
let previousCpu = process.cpuUsage();
let previousCpuTime = performance.now();
const phaseTotals = Object.fromEntries(phases.map(phase => [phase, 0]));
const totals = { unique_bytes: 0, logical_bytes: 0, complete_bytes: 0, prepared_bytes: 0, request_count: 0,
  spool_bytes: 0, spool_files: 0, linked_requests: 0, received_bytes: 0, upstream_sent_bytes: 0,
  largest_complete_body_bytes: 0 };
let spoolReady = false;
let peak;
let phasePeak;
let phaseVisits;
let memory;
let memoryPeak;
let processBaseline;
let limitStats;
let ingressWindow = [], ingressInWindow = 0;
const limitConfig = Object.fromEntries([
  'MAX_ACTIVE_REQUESTS', 'ACTIVE_BODY_BYTES', 'MAX_QUEUED_REQUESTS', 'QUEUED_BODY_BYTES',
  'CONCURRENCY_WAIT_MS', 'MAX_BODY_BYTES', 'REQUESTS_PER_SECOND', 'BODY_BYTES_PER_SECOND',
].map(name => [name, Number(process.env['PROXY_' + name])]));

export function observeLimits(usage) {
  for (const [field, value] of Object.entries(usage)) limitStats.peak[field] = Math.max(limitStats.peak[field] ?? 0, value);
  limitStats.peakTotalBytes = Math.max(limitStats.peakTotalBytes, usage.activeBytes + usage.queuedBytes);
}

export function limitBytes(bytes) {
  const now = performance.now();
  while (ingressWindow.length && ingressWindow[0][0] <= now - 1000) ingressInWindow -= ingressWindow.shift()[1];
  ingressWindow.push([now, bytes]);
  ingressInWindow += bytes;
  limitStats.receivedBytes += bytes;
  limitStats.peakIngressPerSecond = Math.max(limitStats.peakIngressPerSecond, ingressInWindow);
}

export function limitArrival(window) {
  limitStats.accepted++;
  limitStats.peakRequestsPerSecond = Math.max(limitStats.peakRequestsPerSecond, window);
}

export function limitRejection(code) {
  limitStats.rejections[code] = (limitStats.rejections[code] ?? 0) + 1;
}

function sampleMemory() {
  memory = process.memoryUsage();
  for (const name of fields) memoryPeak[name] = Math.max(memoryPeak[name] ?? 0, memory[name]);
}

function reset() {
  ingressWindow = [];
  ingressInWindow = 0;
  limitStats = { peak: { activeRequests: 0, queuedRequests: 0, activeBytes: 0, queuedBytes: 0 },
    peakTotalBytes: 0, receivedBytes: 0, accepted: 0, peakRequestsPerSecond: 0, peakIngressPerSecond: 0, rejections: {} };
  peak = { ...totals };
  phasePeak = { ...phaseTotals };
  phaseVisits = Object.fromEntries(phases.map(phase => [phase, 0]));
  memoryPeak = {};
  sampleMemory();
  processBaseline = { ...memory };
  eventLoopPeakMs = 0;
  apiCpuPeakCores = 0;
  previousCpu = process.cpuUsage();
  previousCpuTime = performance.now();
  loop.reset();
}
reset();

function observePhase(state, phase) {
  if (!state || state.closed || state.phase === phase) return;
  phaseTotals[state.phase] -= state.bytes;
  state.phase = phase;
  phaseTotals[phase] += state.bytes;
  phasePeak[phase] = Math.max(phasePeak[phase], phaseTotals[phase]);
  phaseVisits[phase]++;
  sampleMemory();
}

function change(field, delta) {
  totals[field] += delta;
  peak[field] = Math.max(peak[field], totals[field]);
  if (!spoolMode && field === 'logical_bytes') {
    totals.unique_bytes = totals.logical_bytes;
    peak.unique_bytes = Math.max(peak.unique_bytes, totals.unique_bytes);
  }
}

function finish(state) {
  if (state.closed) return;
  state.closed = true;
  phaseTotals[state.phase] -= state.bytes;
  if (state.spool) apiSpools.delete(state.spool);
  change('logical_bytes', -state.bytes);
  if (state.complete) change('complete_bytes', -state.bytes);
  change('prepared_bytes', -state.prepared);
  change('request_count', -1);
}

async function sampleSpool() {
  try {
    const files = await readdir('/load-body-spool', { withFileTypes: true });
    const sizes = await Promise.all(files.filter(file => file.isFile()).map(async file => {
      try { return [file.name, (await stat(`/load-body-spool/${file.name}`)).size]; }
      catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
    }));
    let spoolBytes = 0;
    let additionalBytes = 0;
    let spoolFiles = 0;
    for (const entry of sizes) {
      if (!entry) continue;
      const [name, size] = entry;
      spoolFiles++;
      spoolBytes += size;
      additionalBytes += Math.max(0, size - (apiSpools.get(name)?.bytes ?? 0));
    }
    change('spool_bytes', spoolBytes - totals.spool_bytes);
    change('spool_files', spoolFiles - totals.spool_files);
    // Merge only within the spool sample. Comparing new chunks to old file
    // sizes can count a file that has already been removed by Nginx.
    change('unique_bytes', totals.logical_bytes + additionalBytes - totals.unique_bytes);
    spoolReady = true;
  } catch {
    spoolReady = false;
  }
}

let scanning = false;
setInterval(async () => {
  sampleMemory();
  eventLoopPeakMs = Math.max(eventLoopPeakMs, loop.max / 1e6);
  const now = performance.now();
  const cpu = process.cpuUsage();
  apiCpuPeakCores = Math.max(apiCpuPeakCores, (cpu.user + cpu.system - previousCpu.user - previousCpu.system) / ((now - previousCpuTime) * 1000));
  previousCpu = cpu;
  previousCpuTime = now;
  if (scanning) return;
  scanning = true;
  try { await sampleSpool(); } finally { scanning = false; }
}, 200).unref();

subscribe('undici:request:create', ({ request }) => {
  const state = context.getStore();
  if (state?.phase === 'sending') upstream.set(request, state);
});
subscribe('undici:request:bodySent', ({ request }) => {
  const state = upstream.get(request);
  if (!state || state.closed) return;
  change('upstream_sent_bytes', state.prepared);
  observePhase(state, 'upstream_response');
});

export function bodyStage(request, phase) { observePhase(requests.get(request), phase); }

export function bodyPrepared(request, bytes) {
  const state = requests.get(request);
  if (!state || state.closed) return;
  state.prepared = bytes;
  change('prepared_bytes', bytes);
  observePhase(state, 'admission');
}

export function observeFetch(request, url, options) {
  const state = requests.get(request);
  if (!state) return fetch(url, options);
  observePhase(state, 'sending');
  return context.run(state, () => fetch(url, options));
}

export function installBodyProbe(app) {
  app.addHook('onRoute', route => {
    if (route.url !== '/v1/*') return;
    const handler = route.handler;
    route.handler = async function (request, reply) {
      const state = requests.get(request);
      if (!state) return handler.call(this, request, reply);
      state.handling = true;
      try { return await handler.call(this, request, reply); }
      finally { finish(state); }
    };
  });

  app.addHook('preParsing', (request, reply, payload, done) => {
    if (request.method !== 'POST' || request.url !== '/v1/responses'
      || request.headers['x-ksapi-load-body'] !== '1') return done(null, payload);
    const header = request.headers['x-ksapi-load-spool'];
    const spool = typeof header === 'string' && header.startsWith('/load-body-spool/') ? basename(header) : null;
    const state = { phase: 'receiving', bytes: 0, prepared: 0, complete: false, handling: false, closed: false, spool };
    if (spool) {
      apiSpools.set(spool, state);
      change('linked_requests', 1);
    }
    requests.set(request, state);
    change('request_count', 1);
    phaseVisits.receiving++;
    const cleanup = () => { if (!state.handling) finish(state); };
    reply.raw.once('close', cleanup);
    reply.raw.once('finish', cleanup);
    const tap = new Transform({
      transform(chunk, _encoding, callback) {
        if (!state.closed) {
          state.bytes += chunk.length;
          this.receivedEncodedLength = state.bytes;
          phaseTotals[state.phase] += chunk.length;
          phasePeak[state.phase] = Math.max(phasePeak[state.phase], phaseTotals[state.phase]);
          change('received_bytes', chunk.length);
          change('logical_bytes', chunk.length);
        }
        callback(null, chunk);
      },
    });
    payload.once('error', error => tap.destroy(error));
    request.raw.once('aborted', () => { tap.destroy(); cleanup(); });
    done(null, payload.pipe(tap));
  });

  const parse = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    const state = requests.get(request);
    if (!state || state.closed) return parse(request, body, done);
    state.complete = true;
    change('complete_bytes', state.bytes);
    change('largest_complete_body_bytes', Math.max(0, state.bytes - totals.largest_complete_body_bytes));
    observePhase(state, 'parse');
    parse(request, body, (error, value) => {
      observePhase(state, 'parsed');
      done(error, value);
    });
  });

  app.get('/__load/body/status', async () => ({ boot, spoolReady, spoolMode, totals, peak, phaseTotals, phasePeak, phaseVisits,
    limits: { config: limitConfig, ...limitStats },
    heapLimit, eventLoopPeakMs, apiCpuPeakCores,
    memory: Object.fromEntries(fields.map(field => [field, memory[field]])), memoryPeak, processBaseline }));
  app.post('/__load/body/reset', async (_request, reply) => {
    if (!spoolReady || totals.request_count || totals.spool_files) return reply.code(409).send({ ready: false });
    totals.received_bytes = 0;
    totals.upstream_sent_bytes = 0;
    totals.linked_requests = 0;
    totals.largest_complete_body_bytes = 0;
    reset();
    return { boot, ready: true, processBaseline };
  });
}

export function bodyPrometheus() {
  const lines = [];
  for (const [name, value] of Object.entries(totals)) lines.push(`ksapi_load_body_${name} ${value}`, `ksapi_load_body_peak_${name} ${peak[name]}`);
  for (const phase of phases) lines.push(
    `ksapi_load_body_phase_bytes{phase="${phase}"} ${phaseTotals[phase]}`,
    `ksapi_load_body_phase_peak_bytes{phase="${phase}"} ${phasePeak[phase]}`,
    `ksapi_load_body_phase_visits{phase="${phase}"} ${phaseVisits[phase]}`,
  );
  for (const field of fields) lines.push(`ksapi_load_body_api_${memoryNames[field]}_bytes ${memory[field]}`,
    `ksapi_load_body_api_peak_${memoryNames[field]}_bytes ${memoryPeak[field]}`);
  lines.push(`ksapi_load_body_api_peak_event_loop_ms ${eventLoopPeakMs}`, `ksapi_load_body_api_peak_cpu_cores ${apiCpuPeakCores}`);
  return `${lines.join('\n')}\n`;
}
