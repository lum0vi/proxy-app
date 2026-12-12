import http from 'k6/http';
import crypto from 'k6/crypto';
import exec from 'k6/execution';
import { sleep } from 'k6';
import { Counter, Gauge, Rate, Trend } from 'k6/metrics';
import { checkoutProduct, emailFor, identity, keyCount, keyFor, models, password, sessionFor, url, webhookSecret } from './fixtures.mjs';

const profile = __ENV.LOAD_PROFILE ?? 'smoke';
const offerVersion = JSON.parse(open('../../apps/web/src/content/offer-version.json')).version;
const contextSteps = [1024, 4096, 8192, 16384, 32768, 65536, 131072];
const textProtocols = ['OPENAI', 'OPENAI_CHAT', 'ANTHROPIC', 'GEMINI'];
if (__ENV.LOAD_PROTOCOL && !textProtocols.includes(__ENV.LOAD_PROTOCOL)) throw new Error('Unsupported LOAD_PROTOCOL');

function integer(name, fallback, min, max) {
  const value = Number(__ENV[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be in [${min}, ${max}]`);
  return value;
}

const vus = integer('LOAD_VUS', 10, 1, 1000);
const duration = __ENV.LOAD_DURATION ?? '2m';
const tokens = integer('LOAD_CONTEXT', 1024, 1024, 131072);
const generation = integer('LOAD_GENERATION_MS', 5000, 100, 300000);
const frames = integer('LOAD_FRAMES', 12, 2, 256);
const words = integer('LOAD_WORDS_PER_FRAME', 8, 1, 512);
if (frames * words > 4096) throw new Error('Configured synthetic output exceeds the chat output budget');
const cancelAfter = integer('LOAD_CANCEL_MS', 1500, 200, 30000);
const portRate = integer('LOAD_RPS', 5, 1, 500);
const maxRateVus = integer('LOAD_RATE_MAX_VUS', 200, 1, 200);
const limitCase = profile === 'global-limits' ? __ENV.LOAD_LIMIT_CASE : '';
const sseBudget = profile === 'sse-budget';
const bodyProfile = profile === 'body-budget' || profile === 'body-smoke';
const bodyBytes = bodyProfile ? integer('LOAD_BODY_BYTES', 4 * 1024 * 1024, 4 * 1024 * 1024, 32 * 1024 * 1024) : 0;
const bodyWave = bodyProfile ? Math.floor(64 * 1024 * 1024 / bodyBytes) : 1;
const bodyRamp = profile === 'body-budget' && vus * bodyBytes >= 512 * 1024 * 1024
  ? Array.from({ length: Math.ceil(vus / bodyWave) }, (_, index) =>
    ({ duration: '3s', target: Math.min(vus, (index + 1) * bodyWave) })) : [];
const backgroundDuration = bodyRamp.length ? `${bodyRamp.length * 3 + 60}s`
  : ({ slots: '27s', bytes: '35s' }[limitCase] ?? (profile === 'spike' ? '107s' : duration));
const baseline = { executor: 'constant-vus', vus, duration };
const arrival = { executor: 'constant-arrival-rate', rate: portRate, timeUnit: '1s', duration,
  preAllocatedVUs: Math.min(maxRateVus, Math.ceil(portRate * (generation / 1000 + 1))), maxVUs: maxRateVus };
const burst = { executor: 'ramping-vus', startVUs: 0, stages: [
  { duration: '5s', target: Math.min(10, vus) }, { duration: '45s', target: Math.min(10, vus) },
  { duration: '1s', target: vus }, { duration: '60s', target: vus }, { duration: '1s', target: 0 },
] };
const scenariosByProfile = {
  smoke: { executor: 'shared-iterations', vus: 1, iterations: 1, maxDuration: '4m', exec: 'smoke' },
  concurrency: { ...baseline, exec: 'infer' },
  rate: { ...arrival, exec: 'infer' },
  spike: { ...burst, exec: 'infer' },
  soak: { ...baseline, exec: 'infer' },
  context: { ...baseline, exec: 'infer' },
  cancel: { ...baseline, exec: 'cancel' },
  invalid: { ...arrival, exec: 'invalid' },
  shared_ip: { ...arrival, exec: 'infer' },
  queue: { ...baseline, exec: 'infer' },
  catalog: { executor: 'constant-arrival-rate', rate: integer('LOAD_CATALOG_RPM', 30, 1, 600), timeUnit: '1m',
    duration, preAllocatedVUs: 8, maxVUs: 32, exec: 'fullCatalog' },
  'body-budget': bodyRamp.length ? { executor: 'ramping-vus', startVUs: 0, exec: 'bodyBudget',
    stages: [...bodyRamp, { duration: '60s', target: vus }] } : { ...baseline, exec: 'bodyBudget' },
  'body-smoke': { ...baseline, exec: 'bodyBudget' },
  'sse-budget': { executor: 'per-vu-iterations', vus, iterations: 1, maxDuration: duration, exec: 'holdSseBudget' },
  'global-limits': {
    slots: { executor: 'constant-arrival-rate', rate: 60, timeUnit: '1s', duration: '6s',
      preAllocatedVUs: 360, maxVUs: 360, exec: 'limitInference' },
    rate: { ...arrival, exec: 'limitRate' },
    bytes: { executor: 'constant-arrival-rate', rate: 4, timeUnit: '1s', duration: '3s',
      preAllocatedVUs: 12, maxVUs: 12, exec: 'limitBody' },
    oversize: { executor: 'shared-iterations', vus: 1, iterations: 1, maxDuration: '20s', exec: 'limitBody' },
    cancel: { ...baseline, exec: 'cancel' },
    mixed: { ...baseline, exec: 'limitInference' },
  }[limitCase],
};
if (!scenariosByProfile[profile]) throw new Error(`Unknown profile or limit stage: ${profile}/${limitCase}`);

const measureBackground = profile !== 'smoke' && profile !== 'catalog' && __ENV.LOAD_BACKGROUND !== '0';
const mixed = profile === 'soak' || limitCase === 'mixed' || __ENV.LOAD_MIXED === '1';
const status = new Counter('load_http_responses');
const failed = new Rate('load_generation_unexpected');
const controlFailed = new Rate('load_control_unexpected');
const controlTime = new Trend('load_control_ms', true);
const headersTime = new Trend('load_sse_headers_ms', true);
const sseCancelled = new Counter('load_sse_budget_cancelled');
const sseMixedPairs = new Counter('load_sse_budget_mixed_pairs');
const guardValue = new Gauge('load_guard_tripped');
const limitSuccess = new Counter('load_limit_success');
const limitOversized = new Counter('load_limit_oversized');
const limitQueueWait = new Trend('load_limit_queue_wait_ms', true);
const soft = (threshold, delayAbortEval = '20s') => ({ threshold, delayAbortEval, abortOnFail: true });
const essentialRoutes = ['account', 'balance', 'key_catalog', 'orders', 'order_create', 'webhook'];
const pressureWindow = { slots: [6, 13], bytes: [3, 11], rate: [2, 12] }[limitCase];
const pressureRoutes = ['account', 'balance', 'orders', 'order_create', 'webhook'];

export const options = {
  scenarios: {
    workload: { ...scenariosByProfile[profile], gracefulStop: `${mixed ? 80 : Math.ceil(generation / 1000) + 20}s` },
    ...(profile !== 'smoke' && { guard: { executor: 'constant-vus', vus: 1,
      duration: backgroundDuration, gracefulStop: '0s', exec: 'guard' } }),
    ...((bodyProfile || limitCase || sseBudget) && { memory_guard: { executor: 'constant-vus', vus: 1,
      duration: backgroundDuration, gracefulStop: '0s', exec: 'bodyMemoryGuard' } }),
    ...(sseBudget && { sse_mixed: { executor: 'constant-vus', vus: 1, startTime: '12s',
      duration: '14s', gracefulStop: '3s', exec: 'mixSseBudget' } }),
    ...(limitCase === 'mixed' && { limit_upload: { executor: 'constant-vus', vus: 2,
      duration, gracefulStop: '35s', exec: 'limitBody' } }),
    ...(measureBackground && {
      dashboard: { executor: 'constant-arrival-rate', rate: integer('LOAD_DASHBOARD_RPM', 30, 1, 600), timeUnit: '1m',
        duration: backgroundDuration, preAllocatedVUs: 8, maxVUs: 32, gracefulStop: '5s', exec: 'dashboard' },
      key_catalog: { executor: 'constant-arrival-rate', rate: integer('LOAD_KEY_CATALOG_RPM', 6, 1, 120), timeUnit: '1m',
        duration: backgroundDuration, preAllocatedVUs: 4, maxVUs: 16, gracefulStop: '10s', exec: 'keyCatalog' },
      checkout: { executor: 'constant-arrival-rate', rate: integer('LOAD_CHECKOUT_RPM', 6, 1, 120), timeUnit: '1m',
        duration: backgroundDuration, preAllocatedVUs: 4, maxVUs: 16, gracefulStop: '15s', exec: 'checkout' },
    }),
  },
  thresholds: {
    load_generation_unexpected: [soft('rate<0.05'), 'rate<0.01'],
    ...(sseBudget && { load_sse_budget_cancelled: [`count==${vus}`], load_sse_budget_mixed_pairs: ['count>0'] }),
    ...(measureBackground && {
      load_control_unexpected: [soft('rate<0.03'), 'rate<0.01'],
      load_control_ms: [soft('p(95)<2000', '35s'), 'p(95)<750'],
      ...Object.fromEntries(essentialRoutes.map(route => [`load_control_ms{route:${route}}`, ['p(95)<750']])),
      ...(pressureWindow && Object.fromEntries(pressureRoutes.map(route =>
        [`load_control_ms{route:${route},window:pressure}`, ['p(95)<750']]))),
      ...(bodyRamp.length && {
        ...Object.fromEntries(essentialRoutes.map(route => [`load_control_ms{route:${route},window:target}`, ['p(95)<750']])),
        'load_control_unexpected{window:target}': ['rate<0.01'],
      }),
      'dropped_iterations{scenario:key_catalog}': ['count==0'],
    }),
    ...(profile === 'catalog' && {
      load_control_unexpected: [soft('rate<0.03'), 'rate<0.01'],
      'load_control_ms{route:catalog}': [soft('p(95)<2000', '35s'), 'p(95)<750'],
    }),
    ...(['rate', 'invalid', 'shared_ip', 'catalog'].includes(profile) ? { 'dropped_iterations{scenario:workload}': ['count==0'] } : {}),
    ...(['slots', 'rate', 'bytes'].includes(limitCase) ? { 'dropped_iterations{scenario:workload}': ['count==0'] } : {}),
  },
  tags: { load_profile: profile, load_stage: __ENV.LOAD_STAGE ?? 'manual' },
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(95)', 'p(99)', 'count'],
  // Avoid full URLs with order and key IDs in remote-write labels.
  systemTags: ['status', 'method', 'name', 'scenario', 'expected_response', 'error_code'],
  maxRedirects: 0,
  noCookiesReset: false,
};

function caller(index) {
  return `198.18.${Math.floor(index / 250)}.${index % 250 + 1}`;
}

function params(name, expected, headers = {}, timeout = '8s') {
  return { headers, timeout, tags: { name }, responseCallback: http.expectedStatuses(...expected) };
}

function target(path) {
  return url + path;
}

function record(response, route, kind) {
  status.add(1, { code: String(response.status), route, kind });
}

function control(response, route, expected, valid = true) {
  record(response, route, 'control');
  const tags = { route };
  if (bodyRamp.length) {
    tags.window = Date.now() - exec.scenario.startTime >= bodyRamp.length * 3000 ? 'target' : 'ramp';
  } else if (pressureWindow) {
    const seconds = (Date.now() - exec.scenario.startTime) / 1000;
    if (seconds >= pressureWindow[0] && seconds < pressureWindow[1]) tags.window = 'pressure';
  }
  controlTime.add(response.timings.duration, tags);
  const ok = expected === response.status && valid;
  controlFailed.add(!ok, tags);
  return ok;
}

function health() {
  const query = encodeURIComponent('max({__name__=~"ksapi_load_guard_.*"}) and count({__name__=~"ksapi_load_guard_.*"}) == 5');
  const result = http.get(target(`/__ksapi_load/prom/query?query=${query}`), params('guard', [200], {}, '5s'));
  if (result.status !== 200) return false;
  try { return result.json('data.result.0.value.1') === '0'; } catch { return false; }
}

export function setup() {
  const result = http.get(target('/__ksapi_load/identity'), params('identity', [200]));
  if (result.status !== 200 || result.json('service') !== identity || result.json('keyCount') !== keyCount) {
    exec.test.abort('Expected the isolated Ksapi load lab on loopback port 18080');
  }
  if (!health()) exec.test.abort('The load lab is not healthy or its Prometheus guard is still warming up');
  if (bodyProfile || limitCase || sseBudget) {
    const probe = http.get(target('/__ksapi_load/body/status'), params('body_probe_fixture', [200]));
    if (probe.status !== 200 || probe.json('spoolReady') !== true) exec.test.abort('The body measurement overlay is not ready');
    const catalog = http.get(target('/v1/models'), params('body_model_fixture', [200], {
      Authorization: `Bearer ${keyFor(0)}`, 'X-Load-Client-IP': '198.18.249.1',
    }));
    if (catalog.status !== 200 || !catalog.json('data')?.some(model => model.id === models.OPENAI)) {
      exec.test.abort('The synthetic model catalog is not ready. Check the mock and worker.');
    }
  }
  if (!measureBackground) return;

  // Discover key IDs before timing the catalog, using fixtures separate from
  // dashboard reads and generation VUs.
  const owners = Array.from({ length: 16 }, (_, offset) => 1000 + offset);
  const summaries = http.batch(owners.map(index => ['GET', target('/api/keys/summary'), null,
    params('catalog_fixture', [200], { ...browser(index), 'X-Load-Client-IP': '198.18.249.1' })]));
  const catalogKeys = summaries.map((response, offset) => {
    const id = response.status === 200 && response.json('keys.0.id');
    if (!id) exec.test.abort(`No catalog fixture key for buyer ${owners[offset]}`);
    return { id, owner: owners[offset] };
  });
  return { catalogKeys };
}

let unhealthy = 0;
export function guard() {
  const ok = health();
  guardValue.add(ok ? 0 : 1);
  unhealthy = ok ? 0 : unhealthy + 1;
  if (unhealthy >= 3) exec.test.abort('Prometheus reports critical overload or missing targets for three consecutive checks');
  sleep(5);
}

export function bodyMemoryGuard() {
  const response = http.get(target('/__ksapi_load/body/safety'), params('body_memory_guard', [200], {}, '1s'));
  if (response.status !== 200) exec.test.abort('Lost the fast body-memory guard');
  const { available, floor } = response.json();
  if (!Number.isFinite(available) || !Number.isFinite(floor) || available <= floor) {
    exec.test.abort(`Body-memory guard stopped the test with ${available} bytes available (floor ${floor})`);
  }
  sleep(0.5);
}

function requestFor(protocol, size) {
  const text = ' test'.repeat(size);
  const messages = [{ role: 'user', content: text }];
  const model = models[protocol];
  if (protocol === 'GEMINI') return ['/v1beta/models/gemini-load:streamGenerateContent?alt=sse',
    { contents: [{ role: 'user', parts: [{ text }] }], generationConfig: { maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: 0 } } }];
  if (protocol === 'ANTHROPIC') return ['/v1/messages', { model, messages, max_tokens: 4096, stream: true }];
  if (protocol === 'OPENAI_CHAT') return ['/v1/chat/completions', { model, messages, max_completion_tokens: 4096, stream: true }];
  return ['/v1/responses', { model, input: messages, max_output_tokens: 4096, stream: true }];
}

const terminal = { OPENAI: 'response.completed', OPENAI_CHAT: '[DONE]', ANTHROPIC: 'message_stop', GEMINI: '"finishReason":"STOP"' };
function send(protocol, size, durationMs, expected = 'success') {
  const index = exec.vu.idInTest - 1;
  const [route, body] = requestFor(protocol, size);
  const timeout = expected === 'cancel' ? `${cancelAfter}ms` : `${Math.ceil(durationMs / 1000) + 20}s`;
  const key = expected === 'invalid' ? 'pk_load_fixture_invalid' : keyFor(index % keyCount);
  const response = http.post(target(route), JSON.stringify(body), params(protocol, [200, 401, 429], {
    'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${key}`,
    'Anthropic-Version': '2023-06-01', 'X-Load-Client-IP': caller(profile === 'shared_ip' ? 0 : index),
    'User-Agent': `ksapi-load/${durationMs}/${Math.min(150, durationMs)}/${frames}/${words}`,
  }, timeout));
  record(response, protocol, expected);
  const bodyText = response.body ?? '';
  const ended = bodyText.includes(terminal[protocol]);
  const field = protocol === 'GEMINI' ? 'promptTokenCount' : protocol === 'OPENAI_CHAT' ? 'prompt_tokens' : 'input_tokens';
  const correctUsage = new RegExp(`"${field}":${size}(?=[,}])`).test(bodyText);
  const succeeded = response.status === 200 && ended && correctUsage;
  const cancelled = !ended && (response.error_code === 1050 || (response.status === 200 && Boolean(response.error)));
  const ok = expected === 'limits' ? limitResult(response, succeeded, ['AI_QUEUE_FULL', 'AI_QUEUE_TIMEOUT', 'AI_RATE_LIMIT'])
    : expected === 'invalid' ? response.status === 401 : expected === 'cancel' ? cancelled
    : expected === 'queue' || profile === 'shared_ip' ? succeeded || response.status === 429 : succeeded;
  if (response.status === 200) headersTime.add(response.timings.waiting, { protocol });
  failed.add(!ok);
  return { ok, status: response.status, requestId: response.headers['X-Proxy-Request-Id'],
    retryAfter: Number(response.headers['Retry-After']) || 1 };
}

function protocolForIteration() {
  return __ENV.LOAD_PROTOCOL ?? textProtocols[(exec.vu.idInTest + exec.vu.iterationInScenario) % textProtocols.length];
}

export function holdSseBudget() {
  const index = exec.vu.idInTest - 1;
  const iteration = exec.scenario.iterationInTest;
  // Ramp the short request and lease acquisition bursts before holding the target.
  sleep(iteration / 10);
  const response = http.post(target('/v1/responses'), JSON.stringify({ model: models.OPENAI, input: ' test', stream: true, max_output_tokens: 32 }), {
    ...params('sse_budget_hold', [200], { Authorization: `Bearer ${keyFor(index % keyCount)}`, 'Content-Type': 'application/json',
      'X-Load-Client-IP': caller(index), 'User-Agent': `ksapi-sse-budget/${iteration === 0 ? 'top-up' : 'fill'}` }, '47s'),
    responseType: 'none',
  });
  const cancelled = response.error_code === 1050 && (response.status === 0 || response.status === 200);
  failed.add(!cancelled);
  if (cancelled) sseCancelled.add(1);
}

export function mixSseBudget() {
  const bytes = 'proxiapp_proxy_sse_buffered_bytes';
  const threshold = (vus * 16 - 1) * 1024 * 1024;
  const probe = http.get(target(`/__ksapi_load/prom/query?query=${bytes}`), params('sse_budget_measure', [200]));
  const held = probe.status === 200 ? Number(probe.json('data.result.0.value.1')) : 0;
  const index = exec.vu.idInTest - 1;
  const image = http.post(target('/v1/images/generations'), JSON.stringify({ model: models.IMAGES, prompt: 'synthetic', n: 1 }),
    params('sse_budget_image', [200], { Authorization: `Bearer ${keyFor(index % keyCount)}`, 'Content-Type': 'application/json',
      'X-Load-Client-IP': caller(index), 'User-Agent': 'ksapi-load/200/100/4/2' }));
  const imageOk = image.status === 200 && !!image.json('data.0.b64_json');
  failed.add(!imageOk);
  const text = send('OPENAI', 1024, 300);
  if (held >= threshold && imageOk && text.ok) sseMixedPairs.add(1);
  sleep(1);
}

export function infer() {
  const offset = exec.vu.idInTest + exec.vu.iterationInScenario;
  const size = mixed ? contextSteps[offset % contextSteps.length] : tokens;
  const durationMs = mixed ? [1000, 5000, 15000, 30000, 60000][offset % 5] : generation;
  const result = send(protocolForIteration(), size, durationMs, profile === 'queue' ? 'queue' : 'success');
  if (profile !== 'rate' && profile !== 'shared_ip' && (!result.ok || result.status === 429)) {
    sleep(Math.min(10, Math.max(1, result.retryAfter)) + Math.random() / 4);
  }
}

let syntheticBody;
function exactBody(bytes) {
  if (!syntheticBody) {
    const prefix = `{"model":"${models.OPENAI}","stream":true,"max_output_tokens":32,"input":[{"role":"user","content":"`;
    const suffix = '"}]}';
    syntheticBody = prefix + 'a'.repeat(bytes - prefix.length - suffix.length) + suffix;
  }
  return syntheticBody;
}

function limitResult(response, succeeded, allowed) {
  if (succeeded) {
    limitSuccess.add(1);
    return true;
  }
  if (response.status !== 429) return false;
  let payload;
  try { payload = response.json(); } catch { return false; }
  const code = payload.error?.details?.[0]?.reason ?? payload.code ?? payload.error?.code;
  if (code === 'AI_QUEUE_TIMEOUT') limitQueueWait.add(response.timings.duration);
  return allowed.includes(code);
}

export function limitInference() {
  const index = exec.scenario.iterationInTest;
  const length = mixed ? contextSteps[index % contextSteps.length] : tokens;
  const ms = mixed ? [2000, 5000, 12000, 20000][index % 4] : generation;
  send(protocolForIteration(), length, ms, 'limits');
}

export function limitRate() {
  const response = http.get(target('/v1/models'), params('limit_rate', [401, 429], {
    'X-Load-Client-IP': caller(exec.scenario.iterationInTest % keyCount),
  }));
  record(response, 'limit_rate', 'generation');
  failed.add(response.status !== 401 && !limitResult(response, false, ['AI_RATE_LIMIT']));
}

export function limitBody() {
  const oversized = limitCase === 'oversize';
  const bytes = limitCase === 'mixed' ? 4 * 1024 * 1024 : 32 * 1024 * 1024 + Number(oversized);
  const index = exec.vu.idInTest - 1;
  const response = http.post(target('/v1/responses'), exactBody(bytes), params('limit_body', [200, 413, 429], {
    'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${keyFor(index % keyCount)}`,
    'X-Load-Client-IP': caller(index), 'X-Ksapi-Load-Body': '1',
    'User-Agent': `ksapi-load/${generation}/150/4/2 ksapi-load-body`,
  }, `${Math.ceil(generation / 1000) + 35}s`));
  record(response, 'limit_body', 'generation');
  if (oversized && response.status === 413) limitOversized.add(1);
  const ok = oversized ? response.status === 413
    : limitResult(response, response.status === 200 && response.body?.includes('response.completed'),
      limitCase === 'mixed' ? ['AI_QUEUE_FULL', 'AI_QUEUE_TIMEOUT', 'AI_RATE_LIMIT'] : ['AI_QUEUE_FULL', 'AI_QUEUE_TIMEOUT']);
  failed.add(!ok);
}

export function bodyBudget() {
  const index = exec.vu.idInTest - 1;
  const response = http.post(target('/v1/responses'), exactBody(bodyBytes), params('body_budget', [200], {
    'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${keyFor(index % keyCount)}`,
    'X-Load-Client-IP': caller(index), 'X-Ksapi-Load-Body': '1',
    'User-Agent': `ksapi-load/${generation}/150/4/2 ksapi-load-body`,
  }, `${Math.ceil(generation / 1000) + 35}s`));
  record(response, 'body_budget', 'generation');
  const ok = response.status === 200 && response.body?.includes('response.completed') && response.body.includes('"input_tokens":');
  failed.add(!ok);
  if (ok) headersTime.add(response.timings.waiting, { protocol: 'OPENAI' });
  else sleep(1);
}

export function cancel() {
  if (!send(protocolForIteration(), tokens, Math.max(generation, cancelAfter * 4), 'cancel').ok) sleep(1);
}

export function invalid() {
  send(protocolForIteration(), tokens, generation, 'invalid');
}

function browser(index) {
  return { Cookie: `proxy_session=${sessionFor(index)}`, 'X-Load-Client-IP': caller(exec.vu.idInTest) };
}

export function dashboard() {
  const index = 1024 + (exec.scenario.iterationInTest % 512);
  const headers = browser(index);
  const routes = [['/api/auth/me', 'account'], ['/api/keys/summary', 'balance'], ['/api/orders', 'orders']];
  const responses = http.batch(routes.map(([path, name]) => ['GET', target(path), null, params(name, [200], headers)]));
  return responses.map((response, position) => control(response, routes[position][1], 200)).every(Boolean);
}

export function keyCatalog({ catalogKeys }) {
  const { id, owner } = catalogKeys[exec.scenario.iterationInTest % catalogKeys.length];
  const response = http.get(target(`/api/keys/${id}/catalog`), params('key_catalog', [200], browser(owner)));
  const key = response.status === 200 && response.json('key');
  control(response, 'key_catalog', 200, key?.id === id
    && Array.isArray(key.models) && key.models.length > 0
    && Array.isArray(key.modelOptions) && key.modelOptions.length > 0);
}

export function fullCatalog() {
  const index = 1024 + (exec.scenario.iterationInTest % 512);
  const response = http.get(target('/api/keys'), params('catalog', [200], browser(index)));
  const keys = response.status === 200 && response.json('keys');
  control(response, 'catalog', 200, Array.isArray(keys) && keys.length > 0
    && keys.every(key => Array.isArray(key.models) && Array.isArray(key.modelOptions)));
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalJson(value[key])]));
  }
  return value;
}

export function checkout() {
  const iteration = exec.scenario.iterationInTest;
  return placeOrder(iteration % 2 ? 'mock' : 'nowpayments', 1536 + (iteration % 512));
}

function placeOrder(provider, index) {
  const headers = { ...browser(index), 'Content-Type': 'application/json' };
  const orderResponse = http.post(target('/api/orders'), JSON.stringify({ productId: checkoutProduct, balanceRub: '1000.00', paymentProvider: provider, offerAccepted: true, offerVersion }),
    params('order_create', [201], headers));
  if (!control(orderResponse, 'order_create', 201)) return false;
  const order = orderResponse.json('order');
  if (provider === 'mock') {
    return control(http.post(target(`/api/payments/mock/${order.id}/complete`), '{}', params('mock_complete', [200], headers)), 'mock_complete', 200);
  }
  const metadata = order.metadata;
  const payload = JSON.stringify({
    actually_paid: metadata.payAmount, order_id: order.id, pay_currency: metadata.payCurrency, payment_id: metadata.payinExtraId,
    payment_status: 'finished', price_amount: metadata.providerPriceAmount, price_currency: metadata.providerPriceCurrency,
  });
  const signature = crypto.hmac('sha512', webhookSecret, payload, 'hex');
  const event = http.post(target('/api/webhooks/nowpayments'), payload,
    params('webhook', [200], { ...headers, 'x-nowpayments-sig': signature }));
  const accepted = control(event, 'webhook', 200, event.status === 200 && event.json('received') === true && !event.json('duplicate'));
  const result = http.get(target(`/api/orders/${order.id}`), params('order_confirm', [200], headers));
  return control(result, 'order_confirm', 200, result.status === 200 && result.json('order.status') === 'FULFILLED') && accepted;
}

export function smoke() {
  const receipts = {};
  for (const protocol of textProtocols) {
    const result = send(protocol, 1024, 300);
    if (!result.ok || !result.requestId) exec.test.abort(`SSE or usage check failed for ${protocol}`);
    receipts[protocol] = result.requestId;
  }
  const buyer = browser(0);
  const keys = http.get(target('/api/keys/summary'), params('smoke_keys', [200], buyer));
  if (keys.status !== 200 || !keys.json('keys.0.id')) exec.test.abort('Expected a funded fixture key');
  const summary = keys.json('keys.0');
  const catalogForKey = http.get(target(`/api/keys/${summary.id}/catalog`), params('smoke_owned_catalog', [200], buyer));
  const legacy = http.get(target('/api/keys'), params('smoke_full_catalog', [200], buyer));
  const foreign = http.get(target(`/api/keys/${summary.id}/catalog`), params('smoke_foreign_catalog', [404], browser(1)));
  const unauthorized = http.get(target('/api/keys/summary'), params('smoke_unauthorized_summary', [401]));
  if ('models' in summary || 'modelOptions' in summary || catalogForKey.status !== 200 || legacy.status !== 200
    || foreign.status !== 404 || unauthorized.status !== 401) exec.test.abort('Key catalog access or summary projection failed');
  const full = legacy.json('keys').find(key => key.id === summary.id);
  const detail = catalogForKey.json('key');
  if (!full || full.models.length === 0 || !Array.isArray(detail?.modelOptions)
    || JSON.stringify(canonicalJson(full)) !== JSON.stringify(canonicalJson(detail))) {
    exec.test.abort('Owner catalog disagrees with the legacy response');
  }
  const { models: _models, modelOptions: _options, ...legacySummary } = full;
  if (JSON.stringify(canonicalJson(legacySummary)) !== JSON.stringify(canonicalJson(summary))) {
    exec.test.abort('Balance summary disagrees with the legacy response');
  }
  const usage = http.get(target(`/api/keys/${keys.json('keys.0.id')}/usage?limit=10`), params('smoke_usage', [200], buyer));
  if (usage.status !== 200 || !textProtocols.every(protocol => usage.json('usage').some(row =>
    row.requestId === receipts[protocol] && row.model === models[protocol] && row.inputTokens === '1024'
    && row.outputTokens === String(frames * words) && row.status === 'SUCCEEDED' && Number(row.cost) > 0))) {
    exec.test.abort('Expected all four streams to be settled with exact usage in PostgreSQL');
  }
  const modelHeaders = { Authorization: `Bearer ${keyFor(0)}`, 'Content-Type': 'application/json',
    'X-Load-Client-IP': caller(5), 'User-Agent': 'ksapi-load/200/100/4/2' };
  const get = path => http.get(target(path), params('smoke_get', [200], modelHeaders));
  const post = (path, body, expected = [200]) => http.post(target(path), JSON.stringify(body), params('smoke_post', expected, modelHeaders));
  const catalog = get('/v1/models');
  const videoEnabled = http.get(target('/api/products'), params('smoke_products', [200])).json('videoGenerationEnabled');
  const visible = Object.values(models).filter(model => videoEnabled || model !== models.VIDEOS);
  if (typeof videoEnabled !== 'boolean' || catalog.status !== 200 || !visible.every(model => catalog.json('data').some(item => item.id === model))
    || (!videoEnabled && catalog.json('data').some(item => item.id === models.VIDEOS))) {
    exec.test.abort('Synthetic model catalog is incomplete');
  }
  const count = post('/v1/messages/count_tokens', { model: models.ANTHROPIC, messages: [{ role: 'user', content: ' test'.repeat(1024) }] });
  if (count.status !== 200 || count.json('input_tokens') !== 1024) exec.test.abort('Token-count endpoint failed');
  for (const operation of ['generations', 'edits']) {
    const image = post(`/v1/images/${operation}`, { model: models.IMAGES, prompt: 'synthetic', n: 1,
      ...(operation === 'edits' ? { image: 'data:image/png;base64,AAAA' } : {}) });
    if (image.status !== 200 || !image.json('data.0.b64_json')) exec.test.abort(`Image ${operation} failed`);
  }
  const video = post('/v1/videos', { model: models.VIDEOS, prompt: 'synthetic', seconds: 4 }, videoEnabled ? [200, 201, 202] : [503]);
  if (!videoEnabled) {
    if (video.status !== 503 || video.json('error.code') !== 'VIDEO_GENERATION_DISABLED') exec.test.abort('Expected video generation to be disabled');
  } else {
  if (![200, 201, 202].includes(video.status)) exec.test.abort(`Video failed with HTTP ${video.status}`);
  const id = video.json('id');
  let state;
  for (let attempt = 0; attempt < 30; attempt++) {
    sleep(2);
    state = get(`/v1/videos/${id}`).json('status');
    if (state === 'completed') break;
  }
  if (state !== 'completed' || get(`/v1/videos/${id}/content`).status !== 200) exec.test.abort('Video delivery failed');
  }
  const oversized = post('/v1/responses', { model: models.OPENAI, input: 'x'.repeat(32 * 1024 * 1024) }, [413]);
  record(oversized, 'edge_size_limit', 'smoke');
  if (oversized.status !== 413 || !send('OPENAI', 1024, 300, 'invalid').ok) exec.test.abort('Expected 413 and invalid-key 401');
  const login = http.post(target('/api/auth/login'), JSON.stringify({ email: emailFor(0), password }),
    params('login', [200], { 'Content-Type': 'application/json', 'X-Load-Client-IP': caller(0) }));
  if (!control(login, 'login', 200)) exec.test.abort('Synthetic buyer login failed');
  if (!dashboard()) exec.test.abort('Synthetic dashboard failed');
  if (!placeOrder('mock', 1536) || !placeOrder('nowpayments', 1537)) exec.test.abort('Synthetic checkout or signed webhook failed');
  if (!send('OPENAI', 1024, Math.max(generation, cancelAfter * 4), 'cancel').ok) exec.test.abort('SSE cancellation failed');
}
