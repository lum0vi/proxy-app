import { buildApp } from './app.js';
import { config } from './config.js';
import { closeDatabase } from './db/index.js';
import { closeModelDatabase } from './proxy/database.js';
import { assertRubAccountingReady } from './db/billing-schema.js';

const app = await buildApp();

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'Shutting down');
  await app.close();
  await Promise.all([closeDatabase(), closeModelDatabase()]);
  process.exit(0);
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

try {
  await assertRubAccountingReady();
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
} catch (error) {
  app.log.error(error);
  await Promise.all([closeDatabase(), closeModelDatabase()]);
  process.exit(1);
}
