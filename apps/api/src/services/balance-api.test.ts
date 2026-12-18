import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { balanceApi, balanceSourceSchema, balanceUsd, fetchBalance } from './balance-api.js';

const dns = vi.hoisted(() => vi.fn());
vi.mock('node:dns/promises', () => ({ lookup: dns }));
vi.mock('node:https', () => ({ request: vi.fn() }));
const transport = vi.mocked(request);
const settings = { origin: 'https://provider.test', poolIds: ['18ca3132-184e-488f-9ab1-e15ca00cc114'], token: 'test-secret', adapter: 'sub2api' };
const source = (options = {}) => balanceApi(balanceSourceSchema.parse({ ...settings, ...options }));

describe('provider balance integrations', () => {
  beforeEach(() => {
    dns.mockReset().mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
    transport.mockReset();
  });
  it('uses net OpenRouter credits and only the DeepSeek USD wallet', () => {
    const router = source({ origin: 'https://openrouter.ai', adapter: 'openrouter' });
    expect(balanceUsd(router, { data: { total_credits: 75.58, total_usage: 5.57 } })).toBe('70.01000000');
    expect(() => balanceUsd(router, { data: { total_credits: 6, total_usage: -999 } })).toThrow();
    const deep = source({ origin: 'https://api.deepseek.com', adapter: 'deepseek' });
    const usd = { currency: 'USD', total_balance: '3.50' };
    const cny = { currency: 'CNY', total_balance: '90' };
    expect(balanceUsd(deep, { balance_infos: [cny, usd] })).toBe('3.50000000');
    expect(balanceUsd(deep, { is_available: false, balance_infos: [usd] })).toBe('0.00000000');
    expect(() => balanceUsd(deep, { balance_infos: [cny] })).toThrow('BALANCE_USD_REQUIRED');
  });
  it('handles quota conversions, nested JSON, negative credit, application-level errors and missing fields', () => {
    expect(balanceUsd(source(), { code: 0, data: { balance: '-1.5' } })).toBe('0.00000000');
    expect(balanceUsd(source({ adapter: 'newapi', remoteUserId: '23', unitsPerUsd: '500000' }),
      { success: true, data: { quota: 567001 } })).toBe('1.13400200');
    const custom = source({ adapter: 'json', fieldPath: 'data.credits.left', endpoint: '/v2/balance', unitsPerUsd: '3' });
    expect(balanceUsd(custom, { data: { credits: { left: 2 } } })).toBe('0.66666666');
    for (const body of [{}, { success: false, data: { balance: 50 } }, { data: { balance: 'NaN' } }, { data: { balance: null } }]) {
      expect(() => balanceUsd(source(), body)).toThrow('BALANCE_INVALID_RESPONSE');
    }
  });
  it('requires HTTPS, known preset hosts, explicit quota units and a same-origin path', () => {
    for (const options of [{ origin: 'http://example.test' }, { origin: 'https://127.0.0.1:3000' },
      { origin: 'https://user:pass@example.test' }, { adapter: 'newapi' }, { adapter: 'openrouter' },
      { adapter: 'json', fieldPath: 'amount', endpoint: '//remote.test/path' },
      { adapter: 'json', fieldPath: 'amount', endpoint: '/v2/../balance' }]) expect(() => source(options)).toThrow();
  });
  it('blocks private or mixed DNS and refuses redirects, large responses and remote error descriptions', async () => {
    dns.mockResolvedValueOnce([{ address: '8.8.8.8' }, { address: '169.254.169.254' }]);
    await expect(fetchBalance(source(), settings.token)).rejects.toThrow('BALANCE_UNREACHABLE');
    expect(transport).not.toHaveBeenCalled();
    const api = source({ adapter: 'json', endpoint: '/balance', fieldPath: 'net', authType: 'x-api-key' });
    for (const [status, payload, expected] of [[302, '', 'BALANCE_HTTP_302'], [403, settings.token, 'BALANCE_HTTP_403'],
      [200, ' '.repeat(65537) + '{"net":20}', 'BALANCE_INVALID_RESPONSE'], [200, '{"net":7}', '']] as const) {
      transport.mockImplementationOnce((url, opts, respond) => {
        expect(String(url)).toBe('https://provider.test/balance');
        expect(opts.headers).toEqual({ 'x-api-key': settings.token, accept: 'application/json', 'accept-encoding': 'identity' });
        opts.lookup?.('provider.test', {}, (_, ip) => expect(ip).toBe('8.8.8.8'));
        const incoming = Object.assign(Readable.from([Buffer.from(payload)]), { statusCode: status,
          headers: { 'content-type': 'application/json', location: 'https://elsewhere.test' } });
        return Object.assign(new EventEmitter(), { end: () => respond?.(incoming as unknown as IncomingMessage) }) as unknown as ClientRequest;
      });
      const result = fetchBalance(api, settings.token);
      if (expected) await expect(result).rejects.toThrow(expected);
      else await expect(result).resolves.toBe('7.00000000');
    }
    expect(transport).toHaveBeenCalledTimes(4);
  });
});
