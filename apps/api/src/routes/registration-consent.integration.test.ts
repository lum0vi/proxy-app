import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { sql } from '../db/index.js';
import { REGISTRATION_CONSENT_SHA256, REGISTRATION_CONSENT_VERSION } from '../legal/consent.js';
import { REGISTRATION_AGREEMENT_SHA256, REGISTRATION_AGREEMENT_VERSION } from '../legal/terms.js';
import { sendMail } from '../services/mailer.js';

vi.mock('../services/mailer.js', () => ({ sendMail: vi.fn(async () => undefined) }));
vi.mock('../config.js', async importOriginal => {
  const original = await importOriginal<typeof import('../config.js')>();
  return { ...original, config: { ...original.config, SMTP_HOST: 'smtp.example.test', TRUST_PROXY: false } };
});

const integration = process.env.RUN_INTEGRATION_TESTS === 'true' ? describe : describe.skip;

integration('registration consent with PostgreSQL', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let email: string;
  const ip = '203.0.113.7';
  const identity = () => ({ name: 'Consent test', email, password: 'Test password 123!' });
  const terms = { agreementAccepted: true, agreementVersion: REGISTRATION_AGREEMENT_VERSION };
  const privacy = { consentAccepted: true, consentVersion: REGISTRATION_CONSENT_VERSION };
  const accepted = () => ({ ...identity(), ...privacy, ...terms });
  const post = (path: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/auth/${path}`, payload, remoteAddress: ip });
  const latestCode = () => vi.mocked(sendMail).mock.lastCall?.[0].text.match(/\b\d{6}\b/)?.[0] ?? '';

  beforeEach(async () => {
    vi.clearAllMocks();
    email = `${randomUUID()}@example.test`;
    app = await buildApp();
  });
  afterEach(async () => {
    await app?.close();
    await sql`DELETE FROM registration_codes WHERE email = ${email}`;
    await sql`DELETE FROM users WHERE email = ${email}`;
  });

  it.each([
    {}, { consentAccepted: false, consentVersion: REGISTRATION_CONSENT_VERSION },
    { consentAccepted: 'true', consentVersion: REGISTRATION_CONSENT_VERSION },
    { consentAccepted: true, consentVersion: 'outdated' },
  ])('rejects absent, false, coerced or stale consent before processing data: %j', async consent => {
    for (const path of ['register/code', 'register']) {
      expect((await post(path, { ...identity(), ...terms, code: '123456', ...consent })).statusCode).toBe(400);
    }
    expect(sendMail).not.toHaveBeenCalled();
    expect(await sql`SELECT email FROM registration_codes WHERE email = ${email}`).toHaveLength(0);
    expect(await sql`SELECT id FROM users WHERE email = ${email}`).toHaveLength(0);
  });

  it.each([
    {}, { agreementAccepted: false, agreementVersion: REGISTRATION_AGREEMENT_VERSION },
    { agreementAccepted: 'true', agreementVersion: REGISTRATION_AGREEMENT_VERSION },
    { agreementAccepted: true, agreementVersion: 'outdated' },
  ])('requires separate current agreement acceptance: %j', async agreement => {
    for (const path of ['register/code', 'register']) {
      expect((await post(path, { ...identity(), ...privacy, code: '123456', ...agreement })).statusCode).toBe(400);
    }
    expect(sendMail).not.toHaveBeenCalled();
    expect(await sql`SELECT email FROM registration_codes WHERE email = ${email}`).toHaveLength(0);
  });

  it('records consent for code issuance, then atomically records current consent once with the verified account', async () => {
    const started = Date.now();
    expect((await post('register/code', accepted())).statusCode).toBe(204);
    const [pending] = await sql`SELECT consent_version, consent_document_sha256, consent_accepted_at, consent_ip::text,
      agreement_version, agreement_document_sha256, agreement_accepted_at FROM registration_codes WHERE email = ${email}`;
    expect(pending).toMatchObject({ consentVersion: REGISTRATION_CONSENT_VERSION, consentDocumentSha256: REGISTRATION_CONSENT_SHA256, consentIp: `${ip}/32` });
    expect(new Date(pending!.consentAcceptedAt).getTime()).toBeGreaterThanOrEqual(started - 1000);
    expect(pending).toMatchObject({ agreementVersion: REGISTRATION_AGREEMENT_VERSION, agreementDocumentSha256: REGISTRATION_AGREEMENT_SHA256 });
    expect(new Date(pending!.agreementAcceptedAt).getTime()).toBeGreaterThanOrEqual(started - 1000);
    const code = latestCode();
    expect(code).toMatch(/^\d{6}$/);
    expect((await post('register', { ...accepted(), code: code === '000000' ? '000001' : '000000' })).statusCode).toBe(400);
    expect(await sql`SELECT id FROM users WHERE email = ${email}`).toHaveLength(0);
    const payload = { ...accepted(), code, acceptedAt: '2000-01-01', documentSha256: 'untrusted' };
    const results = await Promise.all([post('register', payload), post('register', payload)]);
    expect(results.map(r => r.statusCode).sort()).toEqual([201, 400]);
    const response = results.find(r => r.statusCode === 201)!;
    const id = response.json<{ user: { id: string } }>().user.id;
    const records = await sql`SELECT user_id, document_path, document_version, document_sha256, accepted_at, ip::text FROM user_consents WHERE user_id = ${id}`;
    expect(records).toHaveLength(2);
    expect(records.find(r => r.documentPath === '/consent')).toMatchObject({ userId: id, documentPath: '/consent', documentVersion: REGISTRATION_CONSENT_VERSION, documentSha256: REGISTRATION_CONSENT_SHA256, ip: `${ip}/32` });
    expect(records.find(r => r.documentPath === '/terms')).toMatchObject({ userId: id, documentPath: '/terms', documentVersion: REGISTRATION_AGREEMENT_VERSION, documentSha256: REGISTRATION_AGREEMENT_SHA256, ip: `${ip}/32` });
    expect(new Date(records[0]!.acceptedAt).getTime()).toBeGreaterThanOrEqual(started - 1000);
    expect(response.cookies.some(c => c.name === 'proxy_session')).toBe(true);
    expect(await sql`SELECT email FROM registration_codes WHERE email = ${email}`).toHaveLength(0);
  });

  it.each(['consent', 'agreement'])('rejects code issuance without %s evidence and never fabricates acceptance', async document => {
    expect((await post('register/code', accepted())).statusCode).toBe(204);
    const code = latestCode();
    if (document === 'consent') await sql`UPDATE registration_codes SET consent_version = NULL, consent_document_sha256 = NULL, consent_accepted_at = NULL WHERE email = ${email}`;
    else await sql`UPDATE registration_codes SET agreement_version = NULL, agreement_document_sha256 = NULL, agreement_accepted_at = NULL WHERE email = ${email}`;
    expect((await post('register', { ...accepted(), code })).statusCode).toBe(400);
    expect(await sql`SELECT id FROM users WHERE email = ${email}`).toHaveLength(0);
  });

  it('requires the checked consent again at final submission without consuming a valid code on validation failure', async () => {
    expect((await post('register/code', accepted())).statusCode).toBe(204);
    const code = latestCode();
    expect((await post('register', { ...accepted(), code, consentAccepted: false })).statusCode).toBe(400);
    expect((await post('register', { ...accepted(), code, consentVersion: 'outdated' })).statusCode).toBe(400);
    expect((await post('register', { ...accepted(), code, agreementAccepted: false })).statusCode).toBe(400);
    expect((await post('register', { ...accepted(), code, agreementVersion: 'outdated' })).statusCode).toBe(400);
    expect((await post('register', { ...accepted(), code })).statusCode).toBe(201);
  });
});
