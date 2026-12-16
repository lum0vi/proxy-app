import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { sql } from '../db/index.js';
import { hashPassword } from '../lib/crypto.js';
import { sendMail } from '../services/mailer.js';

vi.mock('../services/mailer.js', () => ({ sendMail: vi.fn(async () => undefined) }));
vi.mock('../config.js', async importOriginal => {
  const original = await importOriginal<typeof import('../config.js')>();
  return { ...original, config: { ...original.config, SMTP_HOST: 'smtp.example.test' } };
});

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('password reset', () => {
  const oldPassword = 'Initial password';
  const password = 'Replacement password';
  let email: string;
  let app: Awaited<ReturnType<typeof buildApp>>;

  const post = (path: string, payload: Record<string, string>) => app.inject({ method: 'POST', url: `/api/auth/${path}`, payload });
  const requestCode = (address = email) => post('password-reset/code', { email: address });
  const reset = (code: string) => post('password-reset', { email, code, password });
  const latestCode = () => vi.mocked(sendMail).mock.lastCall?.[0].text.match(/\b\d{6}\b/)?.[0] ?? '';
  const wrongCode = (code: string) => code === '000000' ? '000001' : '000000';

  beforeEach(async () => {
    vi.clearAllMocks();
    email = `${randomUUID()}@example.test`;
    await sql`INSERT INTO users (email, password_hash) VALUES (${email}, ${await hashPassword(oldPassword)})`;
    app = await buildApp();
  });

  afterEach(async () => {
    await app?.close();
    await sql`DELETE FROM users WHERE email = ${email}`;
  });

  it('changes the password once, revokes existing sessions, and keeps the request response generic', async () => {
    const login = await post('login', { email, password: oldPassword });
    expect(login.statusCode).toBe(200);
    const [sessionCookie] = login.cookies;
    if (!sessionCookie) throw new Error('Login did not issue a session cookie');

    const unknown = await requestCode(`unknown-${email}`);
    expect(unknown.statusCode).toBe(204);
    expect(sendMail).not.toHaveBeenCalled();
    const valid = await requestCode(email.toUpperCase());
    expect(valid.statusCode).toBe(unknown.statusCode);
    expect(valid.body).toBe(unknown.body);
    expect((await requestCode()).statusCode).toBe(204);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: email }));

    const code = latestCode();
    expect(code).toMatch(/^\d{6}$/);
    expect((await reset(wrongCode(code))).statusCode).toBe(400);
    const results = await Promise.all([reset(code), reset(code)]);
    expect(results.map(result => result.statusCode).sort()).toEqual([204, 400]);

    const headers = { cookie: `${sessionCookie.name}=${sessionCookie.value}` };
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers })).statusCode).toBe(401);
    expect((await post('login', { email, password: oldPassword })).statusCode).toBe(401);
    expect((await post('login', { email, password })).statusCode).toBe(200);
  });

  it('rejects expired codes and limits attempts until a new code is issued', async () => {
    expect((await requestCode()).statusCode).toBe(204);
    const code = latestCode();
    await sql`UPDATE password_reset_codes SET sent_at = now() - interval '11 minutes'
      WHERE user_id = (SELECT id FROM users WHERE email = ${email})`;
    expect((await reset(code)).statusCode).toBe(400);

    expect((await requestCode()).statusCode).toBe(204);
    expect(sendMail).toHaveBeenCalledTimes(2);
    const freshCode = latestCode();
    for (let index = 0; index < 5; index++) {
      expect((await reset(wrongCode(freshCode))).statusCode).toBe(400);
    }
    expect((await reset(freshCode)).statusCode).toBe(400);
    expect((await post('login', { email, password: oldPassword })).statusCode).toBe(200);
  });
});
