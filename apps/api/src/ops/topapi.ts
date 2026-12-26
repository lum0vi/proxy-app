import { closeDatabase } from '../db/index.js';
import { refreshSettings } from '../services/settings.js';
import { syncTopApi, topApiError } from '../services/topapi.js';

try {
  const action = process.argv[2] ?? 'preview';
  if (action !== 'preview' && action !== 'import' && action !== 'provision') throw new Error('TOPAPI_UNKNOWN_ACTION');
  await refreshSettings();
  console.log(JSON.stringify(await syncTopApi(action), null, 2));
} catch (error) {
  console.error(topApiError(error));
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
