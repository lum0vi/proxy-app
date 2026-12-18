import type { TransactionSql } from 'postgres';
import type { z } from 'zod';
import { installConfig, type AppConfig } from '../config.js';
import { sql } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import { builtin, checkCustomName, compileSettings, envName, groupFor, normalize, settingNames,
  type Setting, type changesSchema } from './setting-definitions.js';
import { environmentOnly, serverNames } from './settings-environment.js';

type Stored = Setting & { updatedAt: Date };
type Snapshot = { revision: number; rows: Stored[]; config: AppConfig };
type Edit = { actorId: string; ip: string; input: z.infer<typeof changesSchema> };

let current: Snapshot | undefined;

// Install only committed versions. A concurrent read on a different connection
// may complete later with an older snapshot.
function publish(snapshot: Snapshot) {
  if (current && current.revision >= snapshot.revision) return;
  installConfig(snapshot.config);
  current = snapshot;
}

export function customSetting(name: string) {
  const item = current?.rows.find(row => row.custom && row.name === name);
  if (!item) return undefined;
  if (item.kind === 'number') return Number(item.value);
  if (item.kind === 'boolean') return item.value === 'true';
  return item.value;
}

async function readRows(tx: TransactionSql) {
  return tx<Stored[]>`SELECT name, kind, value, custom, description, source, updated_at FROM app_settings ORDER BY name`;
}

function fromEnvironment(stored: Stored[], environment: NodeJS.ProcessEnv) {
  const existing = new Map(stored.map(s => [s.name, s]));
  const rows: Setting[] = settingNames.map(name => {
    const row = existing.get(name);
    return row && row.source !== 'default' ? row : builtin(name);
  });
  for (const row of stored) {
    if (!row.custom) continue;
    checkCustomName(row.name);
    rows.push(row);
  }
  return rows.flatMap(row => {
    const raw = environment[envName(row)];
    if (raw === undefined && existing.has(row.name) && row.source !== 'default') return [];
    const value = normalize(row, raw ?? row.value);
    const source = raw === undefined ? 'default' : 'env';
    const previous = existing.get(row.name);
    if (previous && value === previous.value && source === previous.source) return [];
    return [{ ...row, value, source } satisfies Setting];
  });
}

function edits(stored: Stored[], { changes, create, remove }: Edit['input']) {
  const names = [...changes.map(change => change.name), ...(create ? [create.name] : []), ...(remove ? [remove] : [])];
  if (!names.length || new Set(names).size !== names.length) {
    throw new AppError(400, 'DUPLICATE_SETTING', 'Change each setting only once');
  }
  const rows = new Map(stored.map(row => [row.name, row]));
  if (remove && !rows.get(remove)?.custom) throw new AppError(400, 'RESERVED_SETTING', 'Only custom settings can be removed');
  const updates: Setting[] = changes.map(change => {
    const original = rows.get(change.name);
    if (!original) throw new AppError(400, 'UNKNOWN_SETTING', 'Unknown parameter');
    return { ...original, value: normalize(original, change.value), source: 'admin' };
  });
  if (create) {
    checkCustomName(create.name);
    // Previously created custom keys have a separate KSAPI_PARAM_ namespace.
    if (serverNames.has(create.name)) throw new AppError(400, 'RESERVED_SETTING', 'Server parameter name is reserved');
    if (rows.has(create.name)) throw new AppError(409, 'DUPLICATE_SETTING', 'A parameter with this name already exists');
    if (stored.filter(row => row.custom).length >= 100 && !remove) throw new AppError(400, 'CUSTOM_LIMIT', 'At most 100 custom settings');
    const row: Setting = { ...create, custom: true, source: 'admin' };
    updates.push({ ...row, value: normalize(row, row.value) });
  }
  return updates;
}

async function writeSettings(environment: NodeJS.ProcessEnv, edit?: Edit) {
  const snapshot = await sql.begin(async tx => {
    const [state] = await tx<{ revision: number }[]>`SELECT revision FROM app_settings_version WHERE singleton FOR UPDATE`;
    let revision = state!.revision;
    if (edit) {
      if (revision !== edit.input.revision) throw new AppError(409, 'STALE_SETTINGS', 'Reload settings before saving');
      const [actor] = await tx`SELECT id FROM users WHERE id = ${edit.actorId} AND role = 'ADMIN' AND status = 'ACTIVE' FOR SHARE`;
      if (!actor) throw new AppError(403, 'ADMIN_REQUIRED', 'Administrator access required');
    }
    const before = await readRows(tx);
    const changes = edit ? edits(before, edit.input) : fromEnvironment(before, environment);
    const remove = edit?.input.remove;
    if (remove) await tx`DELETE FROM app_settings WHERE name = ${remove} AND custom`;
    if (changes.length) {
      const updated = changes.map(({ name, value, kind, custom, description, source }) =>
        ({ name, value, kind, custom, description, source, updated_by: edit?.actorId ?? null }));
      await tx`INSERT INTO app_settings ${tx(updated)}
        ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, source = EXCLUDED.source,
          updated_at = clock_timestamp(), updated_by = EXCLUDED.updated_by`;
    }
    const rows = await readRows(tx);
    const config = compileSettings(rows);
    if (edit && changes.some(s => s.name === 'CUSTOM_BALANCE_PRODUCT_ID' && s.value)) {
      const [valid] = await tx`SELECT p.id FROM products p JOIN upstream_pools u ON p.pool_id = u.id
        WHERE p.id = ${config.CUSTOM_BALANCE_PRODUCT_ID} AND p.active AND u.active AND p.duration_days IS NULL AND p.currency = 'USD' FOR SHARE`;
      if (!valid) throw new AppError(400, 'INVALID_SETTING', 'Select an active USD product', { name: 'CUSTOM_BALANCE_PRODUCT_ID' });
    }
    if (changes.length || remove) {
      await tx`UPDATE app_settings_version SET revision = revision + 1 WHERE singleton`;
      revision++;
      if (edit) {
        const metadata = { revision, keys: changes.map(s => s.name), removed: remove ?? null };
        await tx`INSERT INTO audit_logs (actor_user_id, action, entity_type, metadata, ip_address)
          VALUES (${edit.actorId}, 'UPDATE_SETTINGS', 'APP_SETTINGS', ${tx.json(metadata)}, ${edit.ip})`;
      }
    }
    return { revision, rows, config };
  });
  publish(snapshot);
}

// API startup owns synchronization. A worker restart must not undo an admin edit.
export function syncSettingsOnStartup(environment: NodeJS.ProcessEnv = process.env) {
  return writeSettings(environment);
}

export async function refreshSettings() {
  const rows = await sql<(Stored & { revision: number })[]>`
    SELECT v.revision, s.name, s.kind, s.value, s.custom, s.description, s.source, s.updated_at
    FROM app_settings_version v CROSS JOIN app_settings s
    WHERE v.singleton AND v.revision > ${current?.revision ?? -1} ORDER BY s.name`;
  if (rows[0]) publish({ revision: rows[0].revision, rows, config: compileSettings(rows) });
}

export function watchSettings() {
  // One cheap version check per process, not per model request.
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try { await refreshSettings(); }
    catch { console.error('Settings refresh failed, keeping the last verified version'); }
    finally { running = false; }
  }, 5000);
  timer.unref();
  return () => clearInterval(timer);
}

export async function adminSettings(edit?: Edit) {
  if (edit) await writeSettings(process.env, edit);
  else await refreshSettings();
  if (!current) throw new AppError(503, 'SETTINGS_NOT_INITIALIZED', 'Start the API to initialize settings');
  const order = new Map<string, number>(settingNames.map((name, i) => [name, i]));
  return {
    revision: current.revision,
    items: [...current.rows].sort((a, b) => (order.get(a.name) ?? order.size) - (order.get(b.name) ?? order.size)).map(row => ({
      name: row.name, value: row.value, kind: row.kind, group: row.custom ? 'custom' : groupFor.get(row.name),
      description: row.description, source: row.source, updatedAt: row.updatedAt,
      envName: envName(row), envDefined: process.env[envName(row)] !== undefined,
    })),
    environment: await environmentOnly(),
  };
}
