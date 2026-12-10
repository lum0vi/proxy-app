import type { FastifyInstance } from 'fastify';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { sendMail } from '../services/mailer.js';
import { z } from 'zod';
import { sql } from '../db/index.js';
import { createSession, destroySession, requireAuth } from '../auth/session.js';
import { AppError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import type { AuthenticatedRequest, AuthUser } from '../types.js';
import { REGISTRATION_CONSENT_SHA256, REGISTRATION_CONSENT_VERSION } from '../legal/consent.js';
import { REGISTRATION_AGREEMENT_SHA256, REGISTRATION_AGREEMENT_VERSION } from '../legal/terms.js';

const emailSchema = z.object({
  email: z.string().trim().email().max(320).transform((value) => value.toLowerCase()),
});

const credentialsSchema = emailSchema.extend({
  password: z.string().min(8).max(200),
});

const registerSchema = credentialsSchema.extend({
  name: z.string().trim().min(2).max(100),
  consentAccepted: z.literal(true),
  consentVersion: z.literal(REGISTRATION_CONSENT_VERSION),
  agreementAccepted: z.literal(true),
  agreementVersion: z.literal(REGISTRATION_AGREEMENT_VERSION),
});

const codeSchema = z.string().regex(/^\d{6}$/);
const resetSchema = credentialsSchema.extend({ code: codeSchema });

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

function codeDigest(purpose: 'registration' | 'password-reset', email: string, code: string) {
  return createHmac('sha256', config.SESSION_SECRET).update(`${purpose}:${email}:${code}`).digest('hex');
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/auth/register/code', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const { email } = registerSchema.parse(request.body);
    if (!config.SMTP_HOST) throw new AppError(503, 'MAIL_UNAVAILABLE', 'Email delivery is unavailable');
    const [existing] = await sql`SELECT id FROM users WHERE email = ${email}`;
    if (existing) throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const digest = codeDigest('registration', email, code);
    await sql`DELETE FROM registration_codes WHERE sent_at < now() - interval '10 minutes'`;
    const rows = await sql`INSERT INTO registration_codes
      (email, digest, consent_version, consent_document_sha256, consent_accepted_at, consent_ip,
        agreement_version, agreement_document_sha256, agreement_accepted_at)
      VALUES (${email}, ${digest}, ${REGISTRATION_CONSENT_VERSION}, ${REGISTRATION_CONSENT_SHA256}, now(), ${request.ip},
        ${REGISTRATION_AGREEMENT_VERSION}, ${REGISTRATION_AGREEMENT_SHA256}, now())
      ON CONFLICT (email) DO UPDATE SET digest = excluded.digest, sent_at = now(), attempts = 0,
        consent_version = excluded.consent_version, consent_document_sha256 = excluded.consent_document_sha256,
        consent_accepted_at = excluded.consent_accepted_at, consent_ip = excluded.consent_ip,
        agreement_version = excluded.agreement_version, agreement_document_sha256 = excluded.agreement_document_sha256,
        agreement_accepted_at = excluded.agreement_accepted_at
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
    const body = registerSchema.extend({ code: codeSchema }).parse(request.body);
    const passwordHash = await hashPassword(body.password);
    const rows = await sql.begin(async tx => {
      const [challenge] = await tx`UPDATE registration_codes SET attempts = attempts + 1
        WHERE email = ${body.email} AND attempts < 5 AND sent_at > now() - interval '10 minutes'
          AND consent_version = ${REGISTRATION_CONSENT_VERSION}
          AND consent_document_sha256 = ${REGISTRATION_CONSENT_SHA256}
          AND consent_accepted_at IS NOT NULL
          AND agreement_version = ${REGISTRATION_AGREEMENT_VERSION}
          AND agreement_document_sha256 = ${REGISTRATION_AGREEMENT_SHA256}
          AND agreement_accepted_at IS NOT NULL
        RETURNING digest`;
      if (challenge?.digest !== codeDigest('registration', body.email, body.code)) return null;
      await tx`DELETE FROM registration_codes WHERE email = ${body.email}`;
      const users = await tx<AuthUser[]>`
      INSERT INTO users (email, password_hash, name)
      VALUES (${body.email}, ${passwordHash}, ${body.name})
      ON CONFLICT (email) DO NOTHING
      RETURNING id, email::text, name, role, status
    `;
      if (users[0]) await tx`INSERT INTO user_consents
        (user_id, document_path, document_version, document_sha256, ip)
        VALUES (${users[0].id}, '/consent', ${REGISTRATION_CONSENT_VERSION}, ${REGISTRATION_CONSENT_SHA256}, ${request.ip}),
          (${users[0].id}, '/terms', ${REGISTRATION_AGREEMENT_VERSION}, ${REGISTRATION_AGREEMENT_SHA256}, ${request.ip})`;
      return users;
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
    await createSession(user.id, reply, user.passwordHash);
    return { user: publicUser(user as unknown as Record<string, unknown>) };
  });

  app.post('/api/auth/password-reset/code', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const { email } = emailSchema.parse(request.body);
    if (!config.SMTP_HOST) throw new AppError(503, 'MAIL_UNAVAILABLE', 'Email delivery is unavailable');

    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const digest = codeDigest('password-reset', email, code);
    const [challenge] = await sql<{ email: string }[]>`
      INSERT INTO password_reset_codes (user_id, digest)
      SELECT id, ${digest} FROM users WHERE email = ${email} AND status = 'ACTIVE'
      ON CONFLICT (user_id) DO UPDATE SET digest = excluded.digest, sent_at = now(), attempts = 0
      WHERE password_reset_codes.sent_at <= now() - interval '1 minute'
      RETURNING (SELECT email::text FROM users WHERE id = password_reset_codes.user_id) AS email
    `;
    if (challenge) {
      // Keep the response independent of the SMTP round trip or delivery outcome.
      void sendMail({
        to: challenge.email,
        subject: 'Ksapi · Код восстановления пароля / Password reset code',
        text: `Код восстановления пароля / Password reset code: ${code}\nДействует 10 минут / Valid for 10 minutes.\nЕсли вы не запрашивали код, проигнорируйте письмо. / If you did not request a code, ignore this email.`,
      }).catch(() => request.log.warn('Password reset email delivery failed'));
    }
    return reply.code(204).send();
  });

  app.post('/api/auth/password-reset', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const { email, code, password } = resetSchema.parse(request.body);
    const digest = Buffer.from(codeDigest('password-reset', email, code), 'hex');
    const changed = await sql.begin(async tx => {
      const [challenge] = await tx<{ userId: string; digest: string }[]>`
        UPDATE password_reset_codes AS c SET attempts = c.attempts + 1
        FROM users AS u
        WHERE c.user_id = u.id AND u.email = ${email} AND u.status = 'ACTIVE'
          AND c.attempts < 5 AND c.sent_at > now() - interval '10 minutes'
        RETURNING c.user_id, c.digest
      `;
      if (!challenge || !timingSafeEqual(Buffer.from(challenge.digest, 'hex'), digest)) return false;

      const passwordHash = await hashPassword(password);
      const [user] = await tx`
        UPDATE users SET password_hash = ${passwordHash}, updated_at = now()
        WHERE id = ${challenge.userId} AND email = ${email} AND status = 'ACTIVE'
        RETURNING id
      `;
      if (!user) return false;
      await tx`DELETE FROM password_reset_codes WHERE user_id = ${challenge.userId}`;
      await tx`DELETE FROM sessions WHERE user_id = ${challenge.userId}`;
      return true;
    });
    if (!changed) throw new AppError(400, 'INVALID_CODE', 'Invalid or expired password reset code');
    return reply.code(204).send();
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
