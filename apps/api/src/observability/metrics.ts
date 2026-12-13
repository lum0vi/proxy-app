import type { FastifyInstance } from 'fastify';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';
import { sql } from '../db/index.js';
import { config } from '../config.js';
import { ceBalanceProvider, providerBalanceStatus } from '../services/provider-balances.js';

export const metricsRegistry = new Registry();
collectDefaultMetrics({ register: metricsRegistry, prefix: 'proxiapp_' });

export const httpRequests = new Counter({
  name: 'proxiapp_http_requests_total',
  help: 'HTTP requests handled by the control plane',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [metricsRegistry],
});

export const httpDuration = new Histogram({
  name: 'proxiapp_http_request_duration_seconds',
  help: 'Control-plane HTTP request duration',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [metricsRegistry],
});

const modelHttpRequests = new Counter({
  name: 'proxiapp_model_http_requests_total',
  help: 'Completed model HTTP requests including rejections before upstream admission; stream errors after HTTP headers may still have status 200',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [metricsRegistry],
});

export const proxyRequests = new Counter({
  name: 'proxiapp_proxy_requests_total',
  help: 'Requests forwarded to upstream AI providers',
  labelNames: ['provider', 'endpoint', 'status'] as const,
  registers: [metricsRegistry],
});

export const routeSelectionDuration = new Histogram({
  name: 'proxiapp_route_selection_seconds',
  help: 'Time to authorize, select and reserve a model route, including rejections and reroutes',
  buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 3],
  registers: [metricsRegistry],
});

export const routeFailovers = new Counter({
  name: 'proxiapp_route_failovers_total',
  help: 'Safe switches to another credential before generation',
  labelNames: ['reason'] as const,
  registers: [metricsRegistry],
});

export const proxyDuration = new Histogram({
  name: 'proxiapp_proxy_request_duration_seconds',
  help: 'End-to-end upstream request duration, including streams',
  labelNames: ['provider', 'endpoint', 'status'] as const,
  buckets: [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300, 600, 900],
  registers: [metricsRegistry],
});

export const queuedProxyRequests = new Gauge({
  name: 'proxiapp_proxy_queued_requests',
  help: 'Model requests waiting for global slots or body bytes in this API process',
  registers: [metricsRegistry],
});

export const sseBufferedBytes = new Gauge({
  name: 'proxiapp_proxy_sse_buffered_bytes',
  help: 'SSE event bytes reserved concurrently by the shared output buffer',
  registers: [metricsRegistry],
});

export const proxyAdmissionSlots = new Gauge({
  name: 'proxiapp_proxy_admission_active_slots',
  help: 'Global model request slots from admission through completion',
  registers: [metricsRegistry],
});

new Gauge({ name: 'proxiapp_proxy_admission_slot_limit', help: 'Configured active model request limit per API process', registers: [metricsRegistry] })
  .set(config.PROXY_MAX_ACTIVE_REQUESTS);
new Gauge({ name: 'proxiapp_proxy_queue_limit', help: 'Configured waiting model request limit per API process', registers: [metricsRegistry] })
  .set(config.PROXY_MAX_QUEUED_REQUESTS);
const bodyLimit = new Gauge({ name: 'proxiapp_proxy_body_limit_bytes', help: 'Configured model body memory budget per API process',
  labelNames: ['state'] as const, registers: [metricsRegistry] });
bodyLimit.set({ state: 'active' }, config.PROXY_ACTIVE_BODY_BYTES);
bodyLimit.set({ state: 'queued' }, config.PROXY_QUEUED_BODY_BYTES);

export const proxyAdmissionBodyBytes = new Gauge({
  name: 'proxiapp_proxy_admission_body_reserved_bytes',
  help: 'Request body bytes reserved by the global model admission gate',
  labelNames: ['state'] as const,
  registers: [metricsRegistry],
});

export const proxyAdmissionRejections = new Counter({
  name: 'proxiapp_proxy_admission_rejections_total',
  help: 'Global model API rejections by admission failure code',
  labelNames: ['reason'] as const,
  registers: [metricsRegistry],
});

export const proxyIngressBodyBytes = new Counter({
  name: 'proxiapp_proxy_ingress_body_bytes_total',
  help: 'Model request body bytes admitted by the shared bandwidth limiter',
  registers: [metricsRegistry],
});

export const upstreamTimeToFirstByte = new Histogram({
  name: 'proxiapp_upstream_first_body_byte_seconds',
  help: 'Time from upstream request start to first response body byte',
  labelNames: ['provider', 'endpoint'] as const,
  buckets: [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300],
  registers: [metricsRegistry],
});

export const proxyAccountingAnomalies = new Counter({
  name: 'proxiapp_proxy_accounting_anomalies_total',
  help: 'Model responses with estimated, unconfirmed or unposted usage',
  labelNames: ['provider', 'kind'] as const,
  registers: [metricsRegistry],
});

export const activeProxyRequests = new Gauge({
  name: 'proxiapp_proxy_active_requests',
  help: 'Currently active upstream requests',
  labelNames: ['provider'] as const,
  registers: [metricsRegistry],
});

export const usageCost = new Counter({
  name: 'proxiapp_wholesale_usage_cost_total',
  help: 'Wholesale usage cost recorded by the gateway',
  labelNames: ['provider', 'model'] as const,
  registers: [metricsRegistry],
});

export const paymentEvents = new Counter({
  name: 'proxiapp_payment_events_total',
  help: 'Payment webhook outcomes',
  labelNames: ['provider', 'status'] as const,
  registers: [metricsRegistry],
});

const poolCredentials = new Gauge({
  name: 'proxiapp_upstream_credentials',
  help: 'Upstream credentials by pool and status',
  labelNames: ['provider', 'status'] as const,
  registers: [metricsRegistry],
});

const poolCapacity = new Gauge({
  name: 'proxiapp_upstream_customer_key_capacity',
  help: 'Customer-key capacity and assignments by provider pool',
  labelNames: ['provider', 'kind'] as const,
  registers: [metricsRegistry],
});

const pendingOrders = new Gauge({
  name: 'proxiapp_pending_orders',
  help: 'Orders awaiting payment or key delivery',
  labelNames: ['status'] as const,
  registers: [metricsRegistry],
});
const customerKeys = new Gauge({ name: 'proxiapp_customer_keys', help: 'Customer keys by product pool and stored status',
  labelNames: ['provider', 'status'] as const, registers: [metricsRegistry] });
const keyRequests = new Gauge({ name: 'proxiapp_key_request_leases', help: 'Request reservations by serving pool: in flight, balance hold or expired',
  labelNames: ['provider', 'state'] as const, registers: [metricsRegistry] });
const busyKeys = new Gauge({ name: 'proxiapp_busy_customer_keys', help: 'Distinct customer keys with unexpired in-flight requests in each serving pool',
  labelNames: ['provider'] as const, registers: [metricsRegistry] });
const reservedCredits = new Gauge({ name: 'proxiapp_customer_reserved_credits_usd', help: 'USD reserved by unexpired request leases in each serving pool',
  labelNames: ['provider'] as const, registers: [metricsRegistry] });
const tonMonitoring = new Gauge({ name: 'proxiapp_ton_monitor_enabled', help: 'Direct TON payment monitoring enabled', registers: [metricsRegistry] });
const tonScanLag = new Gauge({ name: 'proxiapp_ton_scan_lag_seconds', help: 'Oldest TON scan watermark lag; 86400 when not started', registers: [metricsRegistry] });
const tonScanErrors = new Gauge({ name: 'proxiapp_ton_scan_errors', help: 'Wallet scans with an indexer error', registers: [metricsRegistry] });
const tonReviewCount = new Gauge({ name: 'proxiapp_ton_payments_review', help: 'Finalized USDT deposits awaiting manual resolution', registers: [metricsRegistry] });
const videoJobs = new Gauge({ name: 'proxiapp_video_jobs', help: 'Durable video jobs by state', labelNames: ['state'] as const, registers: [metricsRegistry] });
const videoPollLag = new Gauge({ name: 'proxiapp_video_poll_lag_seconds', help: 'Oldest overdue video status check', registers: [metricsRegistry] });

const providerBalance = new Gauge({ name: 'proxiapp_provider_account_balance_usd', help: 'Last confirmed provider account balance in USD',
  labelNames: ['provider'] as const, registers: [metricsRegistry] });
const providerBalanceThreshold = new Gauge({ name: 'proxiapp_provider_account_low_balance_threshold_usd', help: 'Provider low balance alert threshold in USD',
  labelNames: ['provider'] as const, registers: [metricsRegistry] });
const providerBalanceChecked = new Gauge({ name: 'proxiapp_provider_account_balance_checked_timestamp_seconds', help: 'Time of last successful account balance check',
  labelNames: ['provider'] as const, registers: [metricsRegistry] });
const providerBalanceHealthy = new Gauge({ name: 'proxiapp_provider_account_balance_check_healthy', help: 'Whether enabled account balance monitoring is fresh and successful',
  labelNames: ['provider'] as const, registers: [metricsRegistry] });
const providerBalanceMonitoring = new Gauge({ name: 'proxiapp_provider_account_balance_monitor_enabled', help: 'Whether account balance monitoring is enabled',
  labelNames: ['provider'] as const, registers: [metricsRegistry] });

async function refreshBusinessMetrics(): Promise<void> {
  videoJobs.reset();
  for (const row of await sql<{ state: string; count: number }[]>`SELECT state, count(*)::int AS count FROM video_jobs GROUP BY state`) videoJobs.set({ state: row.state }, row.count);
  const [videoLag] = await sql<{ lag: number }[]>`SELECT GREATEST(0, COALESCE(extract(epoch FROM now() - min(poll_after)), 0))::float AS lag
    FROM video_jobs WHERE state IN ('QUEUED','IN_PROGRESS')`;
  videoPollLag.set(videoLag?.lag ?? 0);
  tonMonitoring.set(Number(config.paymentMethods.includes('ton')));
  const [ton] = await sql<{ lag: string; errors: number; review: number }[]>`SELECT
    greatest(COALESCE((SELECT extract(epoch FROM now() - min(scanned_through)) FROM ton_payment_scans), 86400), 0)::text AS lag,
    (SELECT count(*)::int FROM ton_payment_scans WHERE error_code IS NOT NULL) AS errors,
    (SELECT count(*)::int FROM ton_payments WHERE status = 'REVIEW') AS review`;
  tonScanLag.set(Number(ton?.lag ?? 86400)); tonScanErrors.set(ton?.errors ?? 0); tonReviewCount.set(ton?.review ?? 0);
  for (const gauge of [providerBalance, providerBalanceThreshold, providerBalanceChecked, providerBalanceHealthy, providerBalanceMonitoring]) gauge.reset();
  const ceLabels = { provider: ceBalanceProvider };
  providerBalanceMonitoring.set(ceLabels, Number(config.ceBalanceMonitorEnabled));
  if (config.ceBalanceMonitorEnabled) providerBalanceHealthy.set(ceLabels, 0);
  for (const balance of await providerBalanceStatus()) {
    const labels = { provider: balance.provider };
    providerBalanceMonitoring.set(labels, Number(balance.enabled));
    if (!balance.enabled) continue;
    if (balance.balanceUsd !== null) providerBalance.set(labels, Number(balance.balanceUsd));
    providerBalanceThreshold.set(labels, Number(balance.lowThresholdUsd));
    providerBalanceChecked.set(labels, balance.checkedAt ? balance.checkedAt.getTime() / 1000 : 0);
    providerBalanceHealthy.set(labels, Number(!balance.stale && !balance.lastError));
  }
  const pools = await sql<{ provider: string; total: number; assigned: number; reserved: number; sellable: number; unlimited: number }[]>`
    SELECT up.slug AS provider,
      COALESCE(sum(slots.credential_capacity), 0)::int AS total,
      COALESCE(sum(slots.assigned), 0)::int AS assigned,
      COALESCE(sum(slots.reserved), 0)::int AS reserved,
      COALESCE(sum(COALESCE(slots.free_slots, 1)) FILTER (WHERE slots.id IS NOT NULL), 0)::int AS sellable,
      count(*) FILTER (WHERE slots.id IS NOT NULL AND slots.free_slots IS NULL)::int AS unlimited
    FROM upstream_pools up LEFT JOIN sellable_upstream_slots slots ON slots.pool_id = up.id GROUP BY up.id
  `;
  poolCapacity.reset();
  for (const pool of pools) {
    poolCapacity.set({ provider: pool.provider, kind: 'total' }, pool.total);
    poolCapacity.set({ provider: pool.provider, kind: 'assigned' }, pool.assigned);
    poolCapacity.set({ provider: pool.provider, kind: 'reserved' }, pool.reserved);
    poolCapacity.set({ provider: pool.provider, kind: 'sellable' }, pool.sellable);
    poolCapacity.set({ provider: pool.provider, kind: 'unlimited' }, pool.unlimited);
  }

  const credentials = await sql<{ provider: string; status: string; count: number }[]>`
    SELECT up.slug AS provider, uc.status, count(*)::int AS count
    FROM upstream_credentials uc JOIN upstream_pools up ON up.id = uc.pool_id
    GROUP BY up.slug, uc.status
  `;
  poolCredentials.reset();
  for (const row of credentials) poolCredentials.set({ provider: row.provider, status: row.status }, row.count);

  // Bounded labels: never export key IDs, hints, secrets, email or request URLs.
  // Count each key once through its order, independently of request/channel joins.
  const keys = await sql<{ provider: string; status: string; count: number }[]>`
    SELECT up.slug AS provider, ak.status, count(*)::int AS count
    FROM api_keys ak JOIN orders o ON o.id = ak.order_id JOIN upstream_pools up ON up.id = o.pool_id
    GROUP BY up.slug, ak.status
  `;
  customerKeys.reset();
  for (const row of keys) customerKeys.set({ provider: row.provider, status: row.status }, row.count);

  const leases = await sql<{ provider: string; active: number; held: number; expired: number; busy: number; credits: string }[]>`
    SELECT up.slug AS provider,
      count(l.id) FILTER (WHERE l.expires_at > now() AND l.in_flight)::int AS active,
      count(l.id) FILTER (WHERE l.expires_at > now() AND NOT l.in_flight)::int AS held,
      count(l.id) FILTER (WHERE l.expires_at <= now())::int AS expired,
      count(DISTINCT l.api_key_id) FILTER (WHERE l.expires_at > now() AND l.in_flight)::int AS busy,
      COALESCE(sum(l.retail_reserved_cost) FILTER (WHERE l.expires_at > now()), 0)::text AS credits
    FROM upstream_pools up LEFT JOIN upstream_credentials uc ON uc.pool_id = up.id
      LEFT JOIN request_leases l ON l.upstream_credential_id = uc.id
    GROUP BY up.slug
  `;
  keyRequests.reset(); busyKeys.reset(); reservedCredits.reset();
  for (const row of leases) {
    keyRequests.set({ provider: row.provider, state: 'active' }, row.active);
    keyRequests.set({ provider: row.provider, state: 'held' }, row.held);
    keyRequests.set({ provider: row.provider, state: 'expired' }, row.expired);
    busyKeys.set({ provider: row.provider }, row.busy);
    reservedCredits.set({ provider: row.provider }, Number(row.credits));
  }

  const [orders] = await sql<{ pending: number; paid: number }[]>`
    SELECT count(*) FILTER (WHERE status = 'PENDING' AND reserved_until > now())::int AS pending,
      count(*) FILTER (WHERE status = 'PAID')::int AS paid
    FROM orders WHERE status IN ('PENDING', 'PAID')
  `;
  pendingOrders.set({ status: 'pending' }, orders?.pending ?? 0);
  pendingOrders.set({ status: 'paid' }, orders?.paid ?? 0);
}

export async function metricsRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (request) => {
    request.metricsStartedAt = process.hrtime.bigint();
  });
  app.addHook('onResponse', async (request, reply) => {
    if (request.url.startsWith('/metrics')) return;
    const route = request.routeOptions.url ?? 'unmatched';
    const labels = { method: request.method, route, status: String(reply.statusCode) };
    if (request.url.startsWith('/v1/') || request.url.startsWith('/v1beta/')) {
      modelHttpRequests.inc(labels);
      return;
    }
    httpRequests.inc(labels);
    if (request.metricsStartedAt) {
      httpDuration.observe(labels, Number(process.hrtime.bigint() - request.metricsStartedAt) / 1e9);
    }
  });

  app.get('/metrics', async (_request, reply) => {
    await refreshBusinessMetrics();
    reply.header('content-type', metricsRegistry.contentType);
    return metricsRegistry.metrics();
  });
}
