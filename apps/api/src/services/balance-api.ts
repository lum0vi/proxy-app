import { request } from 'node:https';
import { isIP } from 'node:net';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { publicAddress, publicUrl } from '../lib/public-address.js';
import { topApiOrigin } from './topapi-catalog.js';
import { ceOrigin } from './ce-management.js';

const presets = {
  openrouter: ['/api/v1/credits', 'data.total_credits'],
  deepseek: ['/user/balance', 'balance_infos'],
  sub2api: ['/api/v1/auth/me', 'data.balance'],
  newapi: ['/api/user/self', 'data.quota'],
} as const;

export const balanceSourceSchema = z.object({
  poolIds: z.array(z.string().uuid()).min(1).max(64).refine(ids => new Set(ids).size === ids.length),
  adapter: z.enum(['openrouter', 'deepseek', 'sub2api', 'newapi', 'json']),
  origin: z.string().max(512),
  token: z.string().trim().min(8).max(4096).regex(/^[!-~]+$/),
  authType: z.enum(['bearer', 'x-api-key']).default('bearer'),
  endpoint: z.string().max(256).regex(/^\/[a-zA-Z0-9._~-]+(?:\/[a-zA-Z0-9._~-]+)*\/?$/).optional(),
  fieldPath: z.string().max(128).regex(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+){0,7}$/).optional(),
  remoteUserId: z.string().regex(/^[1-9]\d{0,18}$/).optional(),
  unitsPerUsd: z.string().regex(/^\d{1,15}(?:\.\d{1,8})?$/).refine(s => Number(s) > 0).optional(),
}).strict();

type Adapter = keyof typeof presets | 'json';
export type BalanceApi = {
  adapter: Adapter; origin: string; endpoint: string; fieldPath: string; unitsPerUsd: string;
  authType: 'bearer' | 'x-api-key'; remoteUserId: string | null;
};

function invalid(): never {
  throw new AppError(400, 'INVALID_BALANCE_SOURCE', 'Check the HTTPS origin, balance path and account settings');
}

export function balanceApi(input: z.infer<typeof balanceSourceSchema>): BalanceApi {
  let url: URL;
  try { url = publicUrl(input.origin); } catch { return invalid(); }
  if (input.origin !== url.origin || url.protocol !== 'https:' || url.origin === ceOrigin) invalid();
  const adapter = input.adapter;
  if (adapter === 'openrouter' && url.origin !== 'https://openrouter.ai') invalid();
  if (adapter === 'deepseek' && url.origin !== 'https://api.deepseek.com') invalid();
  if (adapter === 'newapi' && (!input.remoteUserId || !input.unitsPerUsd)) invalid();
  const [endpoint, fieldPath] = adapter === 'json' ? [input.endpoint, input.fieldPath] : presets[adapter];
  if (!endpoint || !fieldPath || new URL(endpoint, url).pathname !== endpoint) invalid();
  return { origin: url.origin, adapter, endpoint, fieldPath,
    unitsPerUsd: adapter === 'json' || adapter === 'newapi' ? input.unitsPerUsd ?? '1' : '1',
    authType: adapter === 'json' ? input.authType : 'bearer',
    remoteUserId: adapter === 'newapi' ? input.remoteUserId! : null };
}

export class BalanceReadError extends Error {}
function malformed(): never { throw new BalanceReadError('BALANCE_INVALID_RESPONSE'); }

function readField(json: unknown, path: string): unknown {
  let value = json;
  for (const key of path.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) malformed();
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function amount(v: unknown) {
  if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER) return new Decimal(v);
  if (typeof v !== 'string' || !/^-?\d{1,28}(\.\d{1,24})?$/.test(v)) malformed();
  return new Decimal(v);
}

export function balanceUsd(api: BalanceApi, json: unknown) {
  if (!json || typeof json !== 'object' || Array.isArray(json) || ('success' in json && json.success === false)
    || ('error' in json && json.error) || ('code' in json && ![0, 200, '0', '200'].includes(json.code as number))) malformed();
  if (api.adapter === 'newapi' && api.origin === topApiOrigin) {
    if (String(readField(json, 'data.id')) !== api.remoteUserId) malformed();
    if (readField(json, 'data.status') !== 1) return '0.00000000';
  }
  const raw = readField(json, api.fieldPath);
  let balance: Decimal;
  if (api.adapter === 'openrouter') {
    const spent = amount(readField(json, 'data.total_usage'));
    if (spent.isNegative()) malformed();
    balance = amount(raw).minus(spent);
  } else if (api.adapter === 'deepseek') {
    if (!Array.isArray(raw)) malformed();
    const usd = raw.find(row => row?.currency === 'USD');
    if (!usd) throw new BalanceReadError('BALANCE_USD_REQUIRED');
    balance = amount(usd.total_balance);
    if ('is_available' in json && json.is_available === false) balance = new Decimal(0);
  } else {
    balance = amount(raw).div(api.unitsPerUsd);
  }
  if (!balance.isFinite() || balance.gte('1e12')) malformed();
  return Decimal.max(0, balance).toFixed(8, Decimal.ROUND_DOWN);
}

// No redirects, no request body and no ambient headers. TLS validates the original
// hostname, the socket connects only to the previously verified public IP.
export async function fetchBalance(api: BalanceApi, token: string) {
  const signal = AbortSignal.timeout(8000);
  try {
    const url = publicUrl(api.endpoint, new URL(api.origin));
    if (url.protocol !== 'https:' || url.origin !== api.origin || url.search) invalid();
    const address = await publicAddress(url, signal);
    const headers: Record<string, string> = { accept: 'application/json', 'accept-encoding': 'identity' };
    if (api.authType === 'x-api-key') headers['x-api-key'] = token;
    else headers.authorization = 'Bearer ' + token;
    if (api.remoteUserId) headers['new-api-user'] = api.remoteUserId;
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      const req = request(url, { agent: false, signal, headers, family: isIP(address),
        lookup: (_host, _options, callback) => callback(null, address, isIP(address)) }, resolve);
      req.once('error', reject);
      req.end();
    });
    try {
      if (response.statusCode !== 200) throw new BalanceReadError('BALANCE_HTTP_' + response.statusCode);
      if (!/^application\/(?:[\w.-]+\+)?json(?:;|$)/i.test(response.headers['content-type'] ?? '')) malformed();
      const parts: Buffer[] = [];
      let size = 0;
      for await (const chunk of response) {
        size += chunk.length;
        if (size > 65536) malformed();
        parts.push(chunk);
      }
      return balanceUsd(api, JSON.parse(Buffer.concat(parts).toString('utf8')));
    } finally { response.destroy(); }
  } catch (error) {
    if (error instanceof BalanceReadError) throw error;
    if (error instanceof SyntaxError) malformed();
    throw new BalanceReadError(signal.aborted ? 'BALANCE_TIMEOUT' : 'BALANCE_UNREACHABLE');
  }
}
