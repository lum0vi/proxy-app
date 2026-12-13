import { createHmac, timingSafeEqual } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { prodamusConfigured } from './payment-options.js';
import type { CheckoutOrder, CheckoutResult } from './payments.js';

type Fields = Record<string, unknown>;
// Keep diagnostic codes server-side. Never expose the payload, Sign or the
// failed check to the caller, even when authentication failed.
export class ProdamusNotificationError extends AppError {
  constructor(readonly reason: string) {
    super(400, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Prodamus notification');
  }
}
const invalid = (reason = 'encoding') => new ProdamusNotificationError(reason);
const unsafeKey = (key: string) => ['__proto__', 'constructor', 'prototype'].includes(key);
const record = (value: unknown): value is Fields => value !== null && typeof value === 'object'
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

// Matches Prodamus Hmac.php: recursive strval + ksort + JSON_UNESCAPED_UNICODE.
// Arrays retain their indices; booleans/null use PHP's string representation.
function canonical(value: unknown, depth = 0): unknown {
  if (depth > 12) throw invalid();
  if (Array.isArray(value)) return value.map(item => canonical(item, depth + 1));
  if (record(value)) {
    const output: Fields = Object.create(null);
    for (const key of Object.keys(value).sort()) {
      if (unsafeKey(key)) throw invalid();
      output[key] = canonical(value[key], depth + 1);
    }
    return output;
  }
  if (value === null || value === false) return '';
  if (value === true) return '1';
  if (typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))) throw invalid();
  return String(value);
}

export function prodamusSignature(fields: Fields, secret: string): string {
  const json = JSON.stringify(canonical(fields)).replace(/\//g, '\\/').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return createHmac('sha256', secret).update(json, 'utf8').digest('hex');
}

export function parseProdamusForm(input: unknown): Fields {
  if (record(input)) return input;
  if (typeof input !== 'string' && !Buffer.isBuffer(input)) throw invalid();
  const body = String(input);
  // Some deliveries contain JSON bytes with a non-JSON Content-Type.
  if (body.trimStart().startsWith('{')) {
    try { return JSON.parse(body); } catch { throw invalid(); }
  }
  const result: Fields = Object.create(null);
  const pairs = [...new URLSearchParams(body)];
  if (pairs.length === 0 || pairs.length > 300) throw invalid();
  for (const [name, value] of pairs) {
    if (name.length > 250 || value.length > 16_384 || !/^[\w-]+(?:\[[\w-]+\])*$/.test(name)) throw invalid();
    const path = name.match(/[\w-]+/g)!;
    if (path.length > 10 || path.some(unsafeKey)) throw invalid();
    let node = result;
    for (const part of path.slice(0, -1)) {
      if (!Object.hasOwn(node, part)) node[part] = Object.create(null);
      if (!record(node[part])) throw invalid();
      node = node[part] as Fields;
    }
    const last = path.at(-1)!;
    if (Object.hasOwn(node, last)) throw invalid();
    node[last] = value;
  }
  const arrays = (value: unknown): unknown => {
    if (!record(value)) return value;
    const keys = Object.keys(value);
    if (keys.length && keys.every((key, index) => key === String(index))) return keys.map(key => arrays(value[key]));
    return Object.fromEntries(keys.map(key => [key, arrays(value[key])]));
  };
  return arrays(result) as Fields;
}

// Dashboard URL notifications can also be sent as multipart/form-data.
// Keep duplicate fields for the same strict PHP bracket parser as URL-encoded deliveries.
export async function decodeProdamusBody(body: unknown, contentType = ''): Promise<unknown> {
  if (contentType.split(';')[0]?.trim().toLowerCase() !== 'multipart/form-data') return body;
  if (!Buffer.isBuffer(body)) throw invalid('multipart');
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData();
  } catch { throw invalid('multipart'); }
  const params = new URLSearchParams();
  for (const [key, value] of form.entries()) {
    if (typeof value !== 'string') throw invalid('multipart_file');
    params.append(key, value);
  }
  return params.toString();
}

function encodeForm(fields: Fields): URLSearchParams {
  const form = new URLSearchParams();
  const append = (key: string, value: unknown) => {
    if (value !== null && typeof value === 'object') {
      for (const [nested, entry] of Object.entries(value)) append(`${key}[${nested}]`, entry);
    } else form.append(key, String(value));
  };
  for (const [key, value] of Object.entries(fields)) append(key, value);
  return form;
}

const moscowTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export async function createProdamusCheckout(order: CheckoutOrder): Promise<CheckoutResult> {
  if (!prodamusConfigured()) throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Prodamus is not configured');
  const amount = new Decimal(order.amount);
  if (order.currency !== 'RUB' || !amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > 2) {
    throw new AppError(400, 'INVALID_PAYMENT_CURRENCY', 'Prodamus requires a positive RUB amount');
  }
  const merchant = new URL(config.PRODAMUS_PAYMENT_URL);
  const returnUrl = `${config.PUBLIC_APP_URL.replace(/\/$/, '')}/dashboard/orders/${order.id}`;
  const fields: Fields = {
    do: 'link', order_id: order.id,
    customer_email: order.userEmail,
    products: [{ name: order.productName.slice(0, 200), price: amount.toFixed(2), quantity: '1', sku: order.id,
      type: 'service', paymentMethod: '3', paymentObject: '4' }],
    currency: 'rub', payment_method: 'SBP', available_payment_methods: 'SBP',
    payments_limit: '1', installments_disabled: '1',
    urlReturn: `${returnUrl}?payment=cancelled`, urlSuccess: returnUrl,
    link_expired: moscowTime.format(order.reservedUntil).replace(',', ''),
    callbackType: 'json',
    // Omit both fields from the form and its signature when using the dashboard URL.
    ...(config.PRODAMUS_SYS && {
      sys: config.PRODAMUS_SYS, urlNotification: new URL('/api/webhooks/prodamus', config.PUBLIC_APP_URL).href,
    }),
    _param_ksapi_test: config.PRODAMUS_TEST_MODE ? '1' : '0',
    ...(config.PRODAMUS_TEST_MODE && { demo_mode: '1' }),
  };
  fields.signature = prodamusSignature(fields, config.PRODAMUS_SECRET_KEY);
  try {
    const response = await fetch(merchant, { method: 'POST', body: encodeForm(fields), redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 4096) throw new Error('Checkout failed');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing link');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 4096) throw new Error('Invalid link');
        chunks.push(value);
      }
    } finally { await reader.cancel().catch(() => undefined); }
    const link = new URL(Buffer.concat(chunks).toString('utf8').trim());
    if (link.protocol !== 'https:' || link.username || link.password || link.pathname === '/' || link.href.length > 2048
      || !['https://payform.ru', 'https://tiny.payform.ru', merchant.origin].includes(link.origin)) throw new Error('Invalid link origin');
    return { externalId: order.id, checkoutUrl: link.href, metadata: {
      merchantDomain: merchant.hostname, testPayment: config.PRODAMUS_TEST_MODE, paymentMethod: 'SBP',
    } };
  } catch {
    // Never return the provider's raw response: it can contain email/signatures.
    throw new AppError(502, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Prodamus did not return a valid payment link');
  }
}

const paymentUuid = z.uuidv7();

export function verifyProdamusNotification(body: unknown, signature: unknown) {
  if (!prodamusConfigured()) throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Prodamus is not configured');
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) throw invalid('sign_header');
  const payload = parseProdamusForm(body);
  const matches = (data: Fields, key: string) => timingSafeEqual(Buffer.from(prodamusSignature(data, key), 'hex'), Buffer.from(signature, 'hex'));
  const candidates = [payload, ...(record(payload.submit) ? [payload.submit] : [])];
  // Only inspect the exact object covered by Sign, never unsigned envelope fields.
  const fields = candidates.find(data => matches(data, config.PRODAMUS_SECRET_KEY)
    || (config.NODE_ENV !== 'production' && config.PRODAMUS_TEST_MODE && matches(data, config.PRODAMUS_SECRET_KEY + 'demo')));
  if (!fields) throw invalid('hmac');
  const demoSignature = !matches(fields, config.PRODAMUS_SECRET_KEY);
  const reference = typeof fields.order_id === 'string' || Number.isSafeInteger(fields.order_id) ? String(fields.order_id) : '';
  // order_id is Prodamus's payment reference (UUIDv7 or legacy number).
  // Only order_num identifies our order. Normalize after HMAC verification.
  const paymentId = /^\d{2}-\d{5}-\d{5}$/.test(reference) ? reference.replaceAll('-', '') : reference.toLowerCase();
  const status = typeof fields.payment_status === 'string' ? fields.payment_status : '';
  if (!/^[1-9]\d{0,34}$/.test(paymentId) && !paymentUuid.safeParse(paymentId).success) throw invalid('order_id');
  if (!/^[a-z_]{1,50}$/.test(status)) throw invalid('payment_status');
  if (status !== 'success') return { paymentId, status, confirmation: null };
  const orderId = z.string().uuid().safeParse(fields.order_num);
  const amount = typeof fields.sum === 'string' || typeof fields.sum === 'number' ? String(fields.sum) : '';
  // Custom _param_* values are optional in Prodamus notifications. Only a
  // live, normally signed payment can omit the marker. The database must
  // independently match the invoice's testPayment flag before crediting.
  const marker = fields._param_ksapi_test === undefined && !config.PRODAMUS_TEST_MODE ? '0' : fields._param_ksapi_test;
  const test = typeof marker === 'string' || typeof marker === 'number' ? String(marker) : '';
  const demo = fields.demo_mode !== undefined && fields.demo_mode !== false && fields.demo_mode !== 0
    && fields.demo_mode !== '0' && fields.demo_mode !== '';
  const domain = typeof fields.domain === 'string' ? fields.domain.toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '') : '';
  if (!orderId.success) throw invalid('order_num');
  if (!/^\d{1,12}(?:\.\d{1,2}0{0,6})?$/.test(amount) || new Decimal(amount).lte(0)) throw invalid('sum');
  if (typeof fields.currency !== 'string' || fields.currency.toLowerCase() !== 'rub') throw invalid('currency');
  if (fields.subscription !== undefined) throw invalid('subscription');
  if (!['0', '1'].includes(test) || ((demo || demoSignature) && test !== '1')
    || (test === '1' && (config.NODE_ENV === 'production' || !config.PRODAMUS_TEST_MODE))) throw invalid('mode');
  if (domain !== new URL(config.PRODAMUS_PAYMENT_URL).hostname) throw invalid('domain');
  return { paymentId, status, confirmation: {
    orderId: orderId.data, externalId: orderId.data, amount: new Decimal(amount), currency: 'rub',
    testPayment: test === '1', merchantDomain: domain, providerPaymentId: paymentId,
  } };
}
