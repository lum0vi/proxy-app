import { config } from '../config.js';
import { createModelDatabase, sql, type Database } from '../db/index.js';
import { AppError } from '../lib/errors.js';

const databaseTimeout = () => new AppError(503, 'MODEL_DATABASE_TIMEOUT', 'Model database is temporarily unavailable');
const deadlineErrors = new Set(['55P03', '57014', '25P03', 'CONNECT_TIMEOUT']);

type Lane = { database: Database | undefined; timeoutMs?: number };

// Keep model work out of the control-plane pool. Each lane can be closed on
// its own deadline without interrupting unrelated requests or settlements.
export class ModelDatabasePool {
  private readonly lanes: Lane[];
  private readonly free: Lane[];
  private readonly waiting = new Set<(lane: Lane) => void>();

  constructor(count: number, private readonly connect: (timeoutMs: number) => Database) {
    this.lanes = Array.from({ length: count }, () => ({ database: undefined }));
    this.free = [...this.lanes];
  }

  async run<T>(timeoutMs: number, work: (database: Database) => Promise<T>): Promise<T> {
    const deadline = AbortSignal.timeout(timeoutMs);
    const lane = this.free.pop() ?? await new Promise<Lane>((resolve, reject) => {
      const grant = (available: Lane) => {
        deadline.removeEventListener('abort', abort);
        resolve(available);
      };
      const abort = () => {
        this.waiting.delete(grant);
        reject(databaseTimeout());
      };
      this.waiting.add(grant);
      deadline.addEventListener('abort', abort, { once: true });
    });

    let closing: Promise<void> | undefined;
    const close = () => {
      closing = lane.database?.end({ timeout: 0 });
      lane.database = undefined;
    };
    try {
      if (deadline.aborted) throw databaseTimeout();
      // The server-side timeouts are fixed when the connection is opened.
      if (lane.database && lane.timeoutMs !== timeoutMs) close();
      lane.timeoutMs = timeoutMs;
      lane.database ??= this.connect(timeoutMs);
      deadline.addEventListener('abort', close, { once: true });
      return await work(lane.database);
    } catch (error) {
      if (deadline.aborted || (error instanceof Error && 'code' in error && deadlineErrors.has(String(error.code)))) {
        throw databaseTimeout();
      }
      throw error;
    } finally {
      deadline.removeEventListener('abort', close);
      try { await closing; }
      finally {
        const next = this.waiting.values().next().value;
        if (next) {
          this.waiting.delete(next);
          next(lane);
        } else this.free.push(lane);
      }
    }
  }

  async close() {
    await Promise.all(this.lanes.map(lane => lane.database?.end({ timeout: 0 })));
    for (const lane of this.lanes) lane.database = undefined;
  }
}

const modelDatabase = new ModelDatabasePool(sql.options.max, createModelDatabase);
export const withModelDatabase = <T>(work: (database: Database) => Promise<T>) =>
  modelDatabase.run(config.PROXY_DATABASE_TIMEOUT_MS, work);
export const closeModelDatabase = () => modelDatabase.close();
