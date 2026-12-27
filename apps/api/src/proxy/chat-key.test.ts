import type { FastifyRequest } from 'fastify';
import { beforeEach, expect, it, vi } from 'vitest';
import { chatKeyHash } from './chat-key.js';

const { sql, requireAuth } = vi.hoisted(() => ({ sql: vi.fn(), requireAuth: vi.fn() }));
vi.mock('../db/index.js', () => ({ sql }));
vi.mock('../auth/session.js', () => ({ requireAuth }));

const id = 'a4e77953-213e-406b-abee-2404f7dc65a1';
function request(extra = {}) {
  return { headers: { 'x-ksapi-chat-key-id': id, ...extra } } as unknown as FastifyRequest;
}

beforeEach(() => {
  vi.resetAllMocks();
  requireAuth.mockImplementation(req => { req.authUser = { id: 'owner' }; });
});

it('uses only the selected account key and never requests its secret', async () => {
  sql.mockResolvedValue([{ hash: 'stored-hash' }]);
  await expect(chatKeyHash(request(), '/v1/models')).resolves.toBe('stored-hash');
  expect(sql).toHaveBeenCalledWith(expect.anything(), id, 'owner');
  expect(sql.mock.calls[0]![0].join('?')).toContain('SELECT key_hash AS hash FROM api_keys WHERE id = ? AND user_id = ?');
});

it('rejects missing sessions and keys outside the signed-in account', async () => {
  requireAuth.mockRejectedValueOnce(new Error('Authentication required'));
  await expect(chatKeyHash(request(), '/v1/responses')).rejects.toThrow('Authentication required');
  expect(sql).not.toHaveBeenCalled();
  sql.mockResolvedValue([]);
  await expect(chatKeyHash(request(), '/v1/messages')).rejects.toMatchObject({ statusCode: 403 });
});

it('rejects untrusted origins, ambiguous credentials, invalid IDs and non-chat routes', async () => {
  await expect(chatKeyHash(request({ origin: 'https://other.invalid' }), '/v1/responses')).rejects.toMatchObject({ statusCode: 403 });
  await expect(chatKeyHash(request({ authorization: 'Bearer demo' }), '/v1/models')).rejects.toMatchObject({ statusCode: 400 });
  await expect(chatKeyHash(request({ 'x-ksapi-chat-key-id': 'invalid' }), '/v1/models')).rejects.toThrow();
  await expect(chatKeyHash(request(), '/v1/images/generations')).rejects.toMatchObject({ statusCode: 400 });
  expect(sql).not.toHaveBeenCalled();
});
