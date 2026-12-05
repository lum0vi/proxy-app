import { registerHooks } from 'node:module';

if (process.env.DATABASE_URL !== 'postgres://ksapi_load:load-db-only@postgres:5432/ksapi_load'
  || process.env.UPSTREAM_BASE_URL !== 'http://mock:8081') {
  throw new Error('Body instrumentation requires the isolated load lab');
}

// Instrument the compiled gateway only for this Compose service. Fail startup
// if the corresponding production code moves, instead of reporting empty probes.
const patches = {
  'app.js': [
    ['installModelIngress(app);', 'installBodyProbe(app);\n    installModelIngress(app);'],
  ],
  'proxy/router.js': [
    ["const body = endpoint.startsWith('/v1/images/')", "bodyStage(request, 'transform');\n        const body = endpoint.startsWith('/v1/images/')"],
    ['let clientClosed = false;', 'bodyPrepared(request, body.buffer.byteLength);\n        let clientClosed = false;'],
    ['const response = await fetch(', 'const response = await observeFetch(request, '],
  ],
  'proxy/ingress.js': [
    ['proxyAdmissionSlots.set(usage.activeRequests);', 'observeLimits(usage);\n        proxyAdmissionSlots.set(usage.activeRequests);'],
    ['proxyAdmissionRejections.inc({ reason: error.code });', 'limitRejection(error.code);\n            proxyAdmissionRejections.inc({ reason: error.code });'],
    ['const { ticket } = state;', 'const { ticket } = state;\n        if (ticket.phase === "waiting") bodyStage(request, "waiting");'],
    ['yield part;', 'bodyStage(request, "receiving");\n                            yield part;'],
    ['await ticket.ready;', 'await ticket.ready;\n                if (ticket.phase === "active") bodyStage(request, "receiving");'],
  ],
  'proxy/resources.js': [
    ['this.arrivals.push(now);', 'this.arrivals.push(now);\n        limitArrival(this.arrivals.length);'],
    ['this.tokens -= waiter.bytes;', 'this.tokens -= waiter.bytes;\n            limitBytes(waiter.bytes);'],
  ],
  'observability/metrics.js': [
    ['return metricsRegistry.metrics();', 'return (await metricsRegistry.metrics()) + bodyPrometheus();'],
  ],
};

const probe = 'file:///load/body-probe.mjs';
const imports = {
  'app.js': 'installBodyProbe',
  'proxy/router.js': 'bodyStage, bodyPrepared, observeFetch',
  'proxy/ingress.js': 'bodyStage, observeLimits, limitRejection',
  'proxy/resources.js': 'limitArrival, limitBytes',
  'observability/metrics.js': 'bodyPrometheus',
};

registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    const name = url.replace('file:///app/apps/api/dist/', '');
    if (!Object.hasOwn(patches, name)) return result;
    let source = typeof result.source === 'string' ? result.source : Buffer.from(result.source).toString('utf8');
    for (const [needle, replacement] of patches[name]) {
      if (source.indexOf(needle) < 0 || source.indexOf(needle) !== source.lastIndexOf(needle)) {
        throw new Error(`Body probe could not locate a unique anchor in ${name}: ${needle}`);
      }
      source = source.replace(needle, replacement);
    }
    return { ...result, source: `import { ${imports[name]} } from '${probe}';\n${source}` };
  },
});
