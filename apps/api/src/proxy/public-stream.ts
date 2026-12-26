import { publicModelProblem } from './model-errors.js';
const pageSize = 16 * 1024;
const maxFrameBytes = 32 * 1024 * 1024;

export class EventBufferBudget {
  private reserved = 0;
  constructor(private readonly maxBytes: number, private readonly report?: (bytes: number) => void) {}

  reserve(bytes: number) {
    if (this.reserved + bytes > this.maxBytes) throw new Error('Gateway event buffer budget exhausted');
    this.reserved += bytes;
    this.report?.(this.reserved);
  }

  release(bytes: number) {
    if (!bytes) return;
    this.reserved -= bytes;
    this.report?.(this.reserved);
  }
}

const eventBuffers = new EventBufferBudget(1024 * 1024 * 1024, bytes => sseBufferedBytes.set(bytes));

function publicFrame(frame: string, protocol?: Protocol) {
  const lines = frame.split(/\r?\n/);
  const event = lines.find((line) => line.startsWith('event:'))?.slice(6).trim();
  const data = lines.filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
  let body: Record<string, unknown> | null = null;
  if (data.startsWith('{')) {
    try { body = JSON.parse(data) as Record<string, unknown>; } catch { /* Preserve frames without JSON. */ }
  }
  const failed = event === 'response.failed' || body?.type === 'response.failed';
  if (!failed && event !== 'error' && body?.type !== 'error' && !body?.error) return frame;
  const publicError = publicModelProblem(body) ?? { code: 'MODEL_RESPONSE_FAILED', message: 'The model could not complete the request' };
  const sequence = typeof body?.sequence_number === 'number' ? { sequence_number: body.sequence_number } : {};
  if (event === 'error' || body?.type === 'error' || body?.error) {
    if (protocol === 'ANTHROPIC') return `event: error\ndata: ${JSON.stringify(nativeError('/v1/messages', 502, publicError.code, publicError.message))}`;
    if (protocol === 'GEMINI') return `data: ${JSON.stringify(nativeError('/v1beta/models', 502, publicError.code, publicError.message))}`;
  }
  if (failed) {
    const response = body?.response as Record<string, unknown> | undefined;
    return `event: response.failed\ndata: ${JSON.stringify({
      type: 'response.failed', ...sequence,
      response: { id: response?.id, object: 'response', model: response?.model, status: 'failed', error: publicError, usage: response?.usage },
    })}`;
  }
  if (event === 'error' || body?.type === 'error') {
    return `event: error\ndata: ${JSON.stringify({ type: 'error', ...sequence, ...publicError, param: null })}`;
  }
  if (body?.error) return `data: ${JSON.stringify({ error: { ...publicError, type: 'upstream_error', param: null } })}`;
  return frame;
}

export class PublicEventStream {
  private readonly pages: Buffer[] = [];
  private size = 0;
  private lineEnd = 0;

  constructor(private readonly protocol?: Protocol, private readonly observe?: (frame: Buffer) => void,
    private readonly budget = eventBuffers, private readonly maxBytes = maxFrameBytes) {}

  *push(chunk: Uint8Array): Iterable<string> {
    let start = 0;
    for (let i = 0; i < chunk.byteLength; i++) {
      const byte = chunk[i];
      if (byte === 10 && this.lineEnd) {
        const segment = chunk.subarray(start, i + 1);
        if (this.size) {
          this.append(segment);
          yield* this.render(true);
        } else {
          // A complete event already in the transport chunk needs no pages.
          const bytes = Buffer.from(segment.buffer, segment.byteOffset, segment.byteLength);
          this.checkSize(bytes.length);
          this.budget.reserve(bytes.length);
          try { yield this.encode(bytes, true); }
          finally {
            this.budget.release(bytes.length);
            this.lineEnd = 0;
          }
        }
        start = i + 1;
      } else {
        this.lineEnd = byte === 10 ? 1 : byte === 13 && this.lineEnd === 1 ? 2 : 0;
      }
    }
    this.append(chunk.subarray(start));
  }

  *finish(): Iterable<string> {
    if (this.size) yield* this.render(false);
  }

  close() {
    this.budget.release(this.pages.length * pageSize);
    this.pages.length = 0;
    this.size = 0;
    this.lineEnd = 0;
  }

  private append(bytes: Uint8Array) {
    // At most four delimiter bytes can follow the payload.
    this.checkSize(this.size + bytes.byteLength);
    for (let offset = 0; offset < bytes.byteLength;) {
      const pageOffset = this.size % pageSize;
      if (pageOffset === 0) {
        this.budget.reserve(pageSize);
        this.pages.push(Buffer.allocUnsafe(pageSize));
      }
      const count = Math.min(pageSize - pageOffset, bytes.byteLength - offset);
      this.pages.at(-1)!.set(bytes.subarray(offset, offset + count), pageOffset);
      this.size += count;
      offset += count;
    }
  }

  private *render(terminated: boolean): Iterable<string> {
    try {
      const bytes = this.pages.length === 1 ? this.pages[0]!.subarray(0, this.size) : Buffer.concat(this.pages, this.size);
      // Keep the reservation through downstream backpressure.
      yield this.encode(bytes, terminated);
    } finally { this.close(); }
  }

  private checkSize(bytes: number) {
    if (bytes > this.maxBytes + 4) throw new Error('Response event exceeds the gateway limit');
  }

  private encode(bytes: Buffer, terminated: boolean): string {
    const delimiterSize = terminated ? (bytes.at(-2) === 13 ? 3 : 2) : 0;
    const suffixSize = delimiterSize && bytes.at(-delimiterSize - 1) === 13 ? delimiterSize + 1 : delimiterSize;
    const payloadSize = bytes.length - suffixSize;
    if (payloadSize > this.maxBytes) throw new Error('Response event exceeds the gateway limit');
    this.observe?.(bytes);
    return publicFrame(bytes.toString('utf8', 0, payloadSize), this.protocol) + bytes.toString('ascii', payloadSize);
  }
}
import { nativeError, type Protocol } from './protocols.js';
import { sseBufferedBytes } from '../observability/metrics.js';
