import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth/session.js';
import { AppError } from '../lib/errors.js';
import { chatLinkConcurrency, readChatLink } from '../services/chat-links.js';

const input = z.object({ urls: z.array(z.string().min(1).max(2048)).min(1).max(3) });

export async function chatRoutes(app: FastifyInstance) {
  let activeLinks = 0;
  app.post('/api/chat/links', {
    preHandler: requireAuth,
    bodyLimit: 8192,
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const urls = [...new Set(input.parse(request.body).urls)];
    if (activeLinks + urls.length > chatLinkConcurrency) throw new AppError(429, 'CHAT_LINKS_BUSY', 'Too many pages are being opened');
    activeLinks += urls.length;
    const disconnected = new AbortController();
    const onClose = () => disconnected.abort();
    reply.raw.once('close', onClose);
    if (reply.raw.destroyed) onClose();
    try {
      reply.header('cache-control', 'no-store');
      const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(7000)]);
      return { results: await Promise.all(urls.map(url => readChatLink(url, signal))) };
    } finally {
      activeLinks -= urls.length;
      reply.raw.off('close', onClose);
    }
  });
}
