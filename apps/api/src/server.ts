import { buildApp } from './app.js';
import { config } from './config.js';
import { closeDatabase } from './db/index.js';
import { closeModelDatabase } from './proxy/database.js';
import { syncSettingsOnStartup, watchSettings } from './services/settings.js';

await syncSettingsOnStartup();
const app = await buildApp();
const stopWatching = watchSettings();

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, 'Shutting down');
  stopWatching();
  await app.close();
  await Promise.all([closeDatabase(), closeModelDatabase()]);
  process.exit(0);
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
} catch (error) {
  app.log.error(error);
  await Promise.all([closeDatabase(), closeModelDatabase()]);
  process.exit(1);
}
