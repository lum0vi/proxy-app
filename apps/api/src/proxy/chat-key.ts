import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth/session.js';
import { config } from '../config.js';
import { sql } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import type { AuthenticatedRequest } from '../types.js';

const chatEndpoints = new Set(['/v1/models', '/v1/responses', '/v1/chat/completions', '/v1/messages', '/v1beta/streamGenerateContent']);

// Only the signed-in chat can select by ID. The normal proxy still checks
// key status, expiry, model access, concurrency and credit on each request.
export async function chatKeyHash(request: FastifyRequest, endpoint: string) {
  const { origin, authorization, 'x-api-key': apiKey, 'x-goog-api-key': googleKey } = request.headers;
  if (!chatEndpoints.has(endpoint) || authorization || apiKey || googleKey) {
    throw new AppError(400, 'INVALID_CHAT_REQUEST', 'Invalid chat request');
  }
  if (origin && !config.browserOrigins.includes(origin)) {
    throw new AppError(403, 'INVALID_ORIGIN', 'Request origin is not allowed');
  }
  await requireAuth(request);
  const id = z.string().uuid().parse(request.headers['x-ksapi-chat-key-id']);
  const userId = (request as AuthenticatedRequest).authUser.id;
  const [key] = await sql<{ hash: string }[]>`
    SELECT key_hash AS hash FROM api_keys WHERE id = ${id} AND user_id = ${userId}
  `;
  if (!key) throw new AppError(403, 'API_KEY_INACTIVE', 'API key unavailable');
  return key.hash;
}
