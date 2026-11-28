import type { FastifyInstance } from 'fastify';
import { createHmac, randomInt } from 'node:crypto';
import { config } from '../config.js';
import { sendMail } from '../services/mailer.js';
import { z } from 'zod';
import { sql } from '../db/index.js';
import { createSession, destroySession, requireAuth } from '../auth/session.js';
import { AppError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import type { AuthenticatedRequest, AuthUser } from '../types.js';

const credentialsSchema = z.object({
  email: z.string().email().max(320).transform((value) => value.trim().toLowerCase()),
  password: z.string().min(8).max(200),
});

const registerSchema = credentialsSchema.extend({
  name: z.string().trim().min(2).max(100),
});

const profileSchema = z.object({
  name: z.string().trim().min(2).max(100),
  walletNetwork: z.string().trim().max(50).nullable().optional(),
  walletAddress: z.string().trim().max(256).nullable().optional(),
  locale: z.enum(['ru', 'en']).optional(),
  theme: z.enum(['SYSTEM', 'LIGHT', 'DARK']).optional(),
}).superRefine((value, context) => {
  if (Boolean(value.walletNetwork) !== Boolean(value.walletAddress)) {
    context.addIssue({
      code: 'custom',
      message: 'Wallet network and public address must be provided together',
      path: ['walletAddress'],
    });
  }
});

function publicUser(user: Record<string, unknown>) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    walletNetwork: user.walletNetwork ?? null,
    walletAddress: user.walletAddress ?? null,
    locale: user.locale ?? 'ru',
    theme: user.theme ?? 'SYSTEM',
    createdAt: user.createdAt,
  };
}

function codeDigest(email: string, code: string) {
  return createHmac('sha256', config.SESSION_SECRET).update('registration:' + email + ':' + code).digest('hex');
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/auth/register/code', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const { email } = registerSchema.parse(request.body);
    if (!config.SMTP_HOST) throw new AppError(503, 'MAIL_UNAVAILABLE', 'Email delivery is unavailable');
    const [existing] = await sql`SELECT id FROM users WHERE email = ${email}`;
    if (existing) throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const digest = codeDigest(email, code);
    await sql`DELETE FROM registration_codes WHERE sent_at < now() - interval '10 minutes'`;
    const rows = await sql`INSERT INTO registration_codes (email, digest) VALUES (${email}, ${digest})
      ON CONFLICT (email) DO UPDATE SET digest = excluded.digest, sent_at = now(), attempts = 0
      WHERE registration_codes.sent_at <= now() - interval '1 minute' RETURNING email`;
    if (!rows.length) throw new AppError(429, 'CODE_RECENTLY_SENT', 'Request another code after one minute');
    try {
      await sendMail({ to: email, subject: 'Ksapi · Email verification', text: 'Код регистрации / Registration code: ' + code + '\nДействует 10 минут / Valid for 10 minutes.' });
    } catch {
      await sql`DELETE FROM registration_codes WHERE email = ${email} AND digest = ${digest}`;
      throw new AppError(503, 'MAIL_UNAVAILABLE', 'Could not send verification email');
    }
    return reply.code(204).send();
  });

  app.post('/api/auth/register', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const body = registerSchema.extend({ code: z.string().regex(/^\d{6}$/) }).parse(request.body);
    const passwordHash = await hashPassword(body.password);
    const rows = await sql.begin(async tx => {
      const [challenge] = await tx`UPDATE registration_codes SET attempts = attempts + 1
        WHERE email = ${body.email} AND attempts < 5 AND sent_at > now() - interval '10 minutes'
        RETURNING digest`;
      if (challenge?.digest !== codeDigest(body.email, body.code)) return null;
      await tx`DELETE FROM registration_codes WHERE email = ${body.email}`;
      return tx<AuthUser[]>`
      INSERT INTO users (email, password_hash, name)
      VALUES (${body.email}, ${passwordHash}, ${body.name})
      ON CONFLICT (email) DO NOTHING
      RETURNING id, email::text, name, role, status
    `;
    });
    if (!rows) throw new AppError(400, 'INVALID_CODE', 'Invalid or expired verification code');
    const user = rows[0];
    if (!user) throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
    await createSession(user.id, reply);
    return reply.code(201).send({ user: publicUser(user as unknown as Record<string, unknown>) });
  });

  app.post('/api/auth/login', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const body = credentialsSchema.parse(request.body);
    const rows = await sql<(AuthUser & { passwordHash: string })[]>`
      SELECT id, email::text, name, role, status, password_hash
      FROM users
      WHERE email = ${body.email}
      LIMIT 1
    `;
    const user = rows[0];
    if (!user || user.status !== 'ACTIVE' || !(await verifyPassword(body.password, user.passwordHash))) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    await createSession(user.id, reply);
    return { user: publicUser(user as unknown as Record<string, unknown>) };
  });

  app.post('/api/auth/logout', { preHandler: requireAuth }, async (request, reply) => {
    await destroySession(request, reply);
    return reply.code(204).send();
  });

  app.get('/api/auth/me', { preHandler: requireAuth }, async (request) => {
    const userId = (request as AuthenticatedRequest).authUser.id;
    const [user] = await sql<Record<string, unknown>[]>`
      SELECT id, email::text, name, role, wallet_network, wallet_address, locale, theme, created_at
      FROM users WHERE id = ${userId}
    `;
    return { user: publicUser(user ?? {}) };
  });

  app.patch('/api/profile', { preHandler: requireAuth }, async (request) => {
    const body = profileSchema.parse(request.body);
    const userId = (request as AuthenticatedRequest).authUser.id;
    const [user] = await sql<Record<string, unknown>[]>`
      UPDATE users SET
        name = ${body.name},
        wallet_network = ${body.walletNetwork ?? null},
        wallet_address = ${body.walletAddress ?? null},
        locale = COALESCE(${body.locale ?? null}, locale),
        theme = COALESCE(${body.theme ?? null}, theme),
        updated_at = now()
      WHERE id = ${userId}
      RETURNING id, email::text, name, role, wallet_network, wallet_address, locale, theme, created_at
    `;
    return { user: publicUser(user ?? {}) };
  });
}
