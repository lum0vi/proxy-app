import type { FastifyRequest } from 'fastify';
import { decryptSecret } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { activeProxyRequests, proxyDuration, proxyRequests, routeFailovers, upstreamTimeToFirstByte } from '../observability/metrics.js';
import { acquireLease, unavailable, type LeaseContext } from './accounting.js';
import { withModelDatabase } from './database.js';
import { publicModelProblem } from './model-errors.js';
import { nativeHeaders, upstreamHeaders, type PreparedInference } from './request.js';
import { isJsonMediaType, mediaType } from './response-type.js';
import { RouteScope } from './routing.js';

type Failure = 'credential' | 'overload' | 'unavailable' | 'connect' | 'catalog';
const connectErrors = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

function failedBeforeSend(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof AggregateError) return cause.errors.length > 0 && cause.errors.every(err => connectErrors.has(err?.code));
  return cause instanceof Error && 'code' in cause && connectErrors.has(String(cause.code));
}

export function retryAfterSeconds(headers: Headers): number | undefined {
  const value = headers.get('retry-after');
  if (!value) return;
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  if (Number.isFinite(seconds)) return Math.max(1, Math.min(300, seconds));
}

export async function readBody(response: Response, limit: number, observe?: (bytes: number) => void): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > limit) throw new Error('Upstream response exceeds the gateway body limit');
      observe?.(value.byteLength);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
}

interface Rejection {
  failure?: Failure;
  problem?: ReturnType<typeof publicModelProblem>;
  uncertain?: boolean;
}

// Only explicit pre-generation rejections are replayable. In particular a
// 2xx, a partially received stream, or a gateway timeout is never retried.
async function rejection(response: Response, video: boolean): Promise<Rejection> {
  const { status } = response;
  const type = mediaType(response.headers.get('content-type'));
  let data: Record<string, unknown> = {};
  if (isJsonMediaType(type)) {
    try {
      const bytes = await readBody(response, 64 * 1024);
      const parsed = bytes.length ? JSON.parse(bytes.toString('utf8')) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { uncertain: true };
      data = parsed;
    } catch { return { uncertain: true }; }
  } else {
    await response.body?.cancel().catch(() => undefined);
    if (type === 'text/event-stream') return { uncertain: true };
  }
  const problem = publicModelProblem(data);
  const error = data.error as Record<string, unknown> | undefined;
  if (['usage', 'usageMetadata', 'response', 'choices', 'output', 'candidates', 'data', 'id'].some(field => field in data)
    || error?.usage != null) return { uncertain: true, problem };
  if (problem && problem.code !== 'MODEL_BUSY') return { problem };
  const code = error?.code ?? error?.type ?? data.code;
  if ([400, 404].includes(status) && ['model_not_found', 'model_not_available'].includes(String(code))) {
    return { failure: 'catalog' };
  }
  if (status === 401 || status === 402 || ([400, 403, 429].includes(status) &&
    (['invalid_api_key', 'authentication_error', 'insufficient_quota', 'insufficient_balance',
      'quota_exhausted', 'billing_hard_limit_reached'].includes(String(code))
      || /no active subscription found for this group/i.test(String(error?.message ?? ''))))) return { failure: 'credential' };
  if (status === 429 || status === 529 || (status >= 500 && problem?.code === 'MODEL_BUSY')) return { failure: 'overload', problem };
  if (status === 503 && !video) return { failure: 'unavailable' };
  return { problem, uncertain: status >= 500 };
}

export function videoSnapshot(lease: LeaseContext) {
  return JSON.parse(JSON.stringify({ ...lease, credential: { ...lease.credential, encryptedKey: '' } }));
}

// One logical request, one timeout, one financial hold. No network I/O
// occurs while the lease and the accounting record are being transferred.
export class UpstreamDispatch {
  attempted = false;
  status: number | undefined;
  rejected: Rejection | undefined;
  private started = 0;
  private firstByte = 0;
  private lastByte = 0;
  private bytes = 0;
  private active = false;

  constructor(
    public lease: LeaseContext, private readonly scope: RouteScope,
    private readonly request: FastifyRequest, private readonly hash: string,
    private readonly endpoint: string, private readonly body: PreparedInference,
    private readonly videoId?: string,
  ) {}

  private get model() { return this.lease.servedModel ?? this.body.model; }

  private target() {
    const { buffer, upstreamPath, model } = this.body;
    if (this.model === model) return { buffer, upstreamPath };
    if (this.endpoint.startsWith('/v1beta/')) {
      return { buffer, upstreamPath: upstreamPath.replace('/models/' + model + ':', '/models/' + this.model + ':') };
    }
    // Rewrite only the top-level model in the validated JSON. Tool arguments,
    // message text and identifiers must survive verbatim.
    const payload = JSON.parse(buffer.toString('utf8'));
    payload.model = this.model;
    return { upstreamPath, buffer: Buffer.from(JSON.stringify(payload)) };
  }

  async send(signal: AbortSignal): Promise<Response> {
    for (;;) {
      signal.throwIfAborted();
      const { credential, key, requestId } = this.lease;
      this.scope.tried.add(credential.id);
      this.started = performance.now();
      activeProxyRequests.inc({ provider: credential.providerSlug });
      this.active = true;
      let response: Response | undefined;
      let failure: Failure | undefined;
      let secret: string | undefined;
      try {
        secret = decryptSecret(credential.encryptedKey);
        const headers = this.videoId
          ? new Headers({ authorization: `Bearer ${secret}`, 'idempotency-key': this.videoId, 'x-proxy-request-id': requestId })
          : nativeHeaders(upstreamHeaders(this.request, key.id, secret, requestId), this.request, this.endpoint, secret);
        headers.set('content-type', this.body.contentType);
        const target = this.target();
        this.attempted = true;
        response = await fetch(`${credential.baseUrl.replace(/\/+$/, '')}${target.upstreamPath}`, {
          method: 'POST', headers, body: new Uint8Array(target.buffer), redirect: 'manual', signal,
        });
        this.status = response.status;
        if (response.ok) return response;
        this.rejected = await rejection(response, Boolean(this.videoId));
        failure = this.rejected.failure;
        if (!failure) {
          // A gateway can lose the response to an already accepted request.
          // Cool down this route for future calls, without resending this one.
          if (this.rejected.uncertain && response.status >= 500) await this.penalize('unavailable', response);
          return response;
        }
      } catch (error) {
        if (signal.aborted || response || (secret !== undefined && !this.attempted)) throw error;
        if (this.attempted && !failedBeforeSend(error)) {
          await this.penalize('unavailable');
          throw error;
        }
        failure = this.attempted ? 'connect' : 'credential';
        this.attempted = false;
        if (failure === 'connect') this.scope.offlineOrigins.add(new URL(credential.baseUrl).origin);
      }

      // This attempt was definitely rejected. If authorization or the DB
      // blocks a switch, it is still safe to release an unsubmitted video.
      this.attempted = false;
      this.scope.failedPools.add(this.lease.rate.poolId);
      this.scope.failedOrigins.add(new URL(credential.baseUrl).origin);
      await this.penalize(failure, response);
      const next = this.scope.tried.size < this.scope.maxAttempts && !signal.aborted
        ? await this.move(signal) : undefined;
      if (!next) {
        if (response) return response;
        throw unavailable();
      }
      this.finish(String(response?.status ?? 502));
      routeFailovers.inc({ reason: failure });
      this.lease = next;
      this.rejected = undefined;
      this.status = undefined;
    }
  }

  private async move(signal: AbortSignal) {
    const previous = this.lease;
    try {
      return await withModelDatabase(db => db.begin(async tx => {
        signal.throwIfAborted();
        if (this.videoId) {
          const [job] = await tx`SELECT id FROM video_jobs WHERE id = ${this.videoId} AND state = 'SUBMITTING'
            AND upstream_id IS NULL AND api_key_id = ${previous.key.id} AND request_id = ${previous.requestId}
            AND lease_id = ${previous.id} AND upstream_credential_id = ${previous.credential.id} FOR UPDATE`;
          if (!job) throw unavailable();
        }
        const next = await acquireLease(this.hash, this.endpoint, this.body, tx, this.scope, previous);
        if (this.videoId) await tx`UPDATE video_jobs SET upstream_credential_id = ${next.credential.id},
          accounting = ${tx.json(videoSnapshot(next))}, updated_at = now() WHERE id = ${this.videoId}`;
        signal.throwIfAborted();
        return next;
      }));
    } catch (error) {
      // Preserve the last provider's status and Retry-After when no backup
      // exists. Account, policy and database errors must not be bypassed.
      if (error instanceof AppError && ['UPSTREAM_UNAVAILABLE', 'UPSTREAM_BUSY', 'MODEL_NOT_AVAILABLE',
        'MODEL_NOT_PRICED'].includes(error.code)) return;
      throw error;
    }
  }

  private async penalize(failure: Failure, response?: Response) {
    const { credential, requestId } = this.lease;
    const pause = (response && retryAfterSeconds(response.headers)) ?? (failure === 'overload' ? 3 : 10);
    try {
      await withModelDatabase(async db => {
        if (failure === 'catalog') {
          await db`UPDATE upstream_credentials SET provider_models = array_remove(COALESCE(provider_models, available_models), ${this.model}),
            last_error = 'Model unavailable until the next catalog check', updated_at = now()
            WHERE id = ${credential.id} AND status = 'ACTIVE' AND encrypted_key = ${credential.encryptedKey}`;
        } else if (failure === 'credential') {
          await db`UPDATE upstream_credentials SET status = 'DEGRADED', catalog_valid_until = NULL,
            last_error = ${response ? 'Inference returned HTTP ' + response.status : 'Credential unavailable'}, updated_at = now()
            WHERE id = ${credential.id} AND status = 'ACTIVE' AND encrypted_key = ${credential.encryptedKey}`;
        } else {
          await db`UPDATE upstream_credentials SET routing_retry_at =
            GREATEST(routing_retry_at, now() + ${pause} * interval '1 second')
            WHERE id = ${credential.id} AND status = 'ACTIVE' AND encrypted_key = ${credential.encryptedKey}`;
        }
      });
    } catch { this.request.log.warn({ requestId }, 'Could not save upstream health'); }
  }

  observe = (bytes: number, downstreamWaitMs = 0) => {
    if (!bytes) return;
    this.lastByte = performance.now() - downstreamWaitMs;
    this.bytes += bytes;
    if (this.firstByte) return;
    this.firstByte = this.lastByte;
    upstreamTimeToFirstByte.observe({ provider: this.lease.credential.providerSlug, endpoint: this.endpoint },
      (this.firstByte - this.started) / 1000);
  };

  async recordSpeed() {
    if (!this.bytes) return;
    const { credential, requestId } = this.lease;
    const latency = Math.max(1, this.firstByte - this.started);
    const speed = this.bytes * 1000 / Math.max(1, this.lastByte - this.started);
    // The sample is advisory. No writes in the billing transaction, no
    // per-request history, and no transfer of scores to a rotated secret.
    try {
      await withModelDatabase(async db => {
        await db`
          INSERT INTO upstream_route_stats AS old (upstream_credential_id, model, endpoint, first_byte_ms, bytes_per_second)
          SELECT id, ${this.model}, ${this.endpoint}, ${latency}, ${speed} FROM upstream_credentials
          WHERE id = ${credential.id} AND encrypted_key = ${credential.encryptedKey} FOR KEY SHARE
          ON CONFLICT (upstream_credential_id, model, endpoint) DO UPDATE SET
            first_byte_ms = CASE WHEN old.measured_at < now() - interval '30 minutes' THEN EXCLUDED.first_byte_ms
              ELSE old.first_byte_ms * 0.8 + EXCLUDED.first_byte_ms * 0.2 END,
            bytes_per_second = CASE WHEN old.measured_at < now() - interval '30 minutes' THEN EXCLUDED.bytes_per_second
              ELSE old.bytes_per_second * 0.8 + EXCLUDED.bytes_per_second * 0.2 END,
            samples = old.samples + 1, measured_at = now()
        `;
      });
    } catch { this.request.log.warn({ requestId }, 'Could not update upstream speed'); }
  }

  finish(status: string) {
    if (!this.active) return;
    this.active = false;
    const provider = this.lease.credential.providerSlug;
    activeProxyRequests.dec({ provider });
    const labels = { provider, endpoint: this.endpoint, status };
    proxyRequests.inc(labels);
    proxyDuration.observe(labels, (performance.now() - this.started) / 1000);
  }
}
