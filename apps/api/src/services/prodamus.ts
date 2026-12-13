import { createHmac, timingSafeEqual } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { prodamusConfigured } from './payment-options.js';
import type { CheckoutOrder, CheckoutResult } from './payments.js';

const invalid = () => new AppError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Prodamus notification');

function normalize(value: unknown, depth = 0): unknown {
  if (depth > 12) throw invalid();
  if (Array.isArray(value)) return value.map(item => normalize(item, depth + 1));
  if (value && typeof value === 'object') {
    const fields = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(fields).sort().map(key => [key, normalize(fields[key], depth + 1)]));
  }
  if (value === null || value === false) return '';
  if (value === true) return '1';
  return String(value);
}

// Prodamus signs nested data before encoding the form. Match PHP's escaped slashes.
export function prodamusSignature(payload: unknown, secret: string): string {
  const json = JSON.stringify(normalize(payload)).replaceAll('/', '\\/');
  return createHmac('sha256', secret).update(json).digest('hex');
}

const moscowTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export async function createProdamusCheckout(order: CheckoutOrder): Promise<CheckoutResult> {
  if (!prodamusConfigured()) throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Prodamus is not configured');
  if (order.currency !== 'RUB') throw new AppError(400, 'INVALID_CURRENCY', 'Prodamus checkout requires RUB');
  const amount = new Decimal(order.amount);
  if (!amount.isFinite() || amount.lte(0) || amount.decimalPlaces() > 2) throw new AppError(400, 'INVALID_AMOUNT', 'Invalid RUB amount');

  const origin = new URL(config.PUBLIC_APP_URL).origin;
  const returnUrl = origin + '/dashboard/orders/' + order.id;
  const fields = {
    do: 'link', order_id: order.id, customer_email: order.userEmail,
    currency: 'rub', payment_method: 'SBP', available_payment_methods: 'SBP',
    payments_limit: '1', installments_disabled: '1',
    link_expired: moscowTime.format(order.reservedUntil).replace(',', ''),
    callbackType: 'json',
    // Without SYS the merchant account supplies the notification URL.
    ...(config.PRODAMUS_SYS && { sys: config.PRODAMUS_SYS, urlNotification: origin + '/api/webhooks/prodamus' }),
    urlSuccess: returnUrl, urlReturn: returnUrl + '?payment=cancelled',
    ...(config.PRODAMUS_TEST_MODE && { demo_mode: '1' }),
  };
  const product = { name: order.productName, price: amount.toFixed(2), quantity: '1', type: 'service' };
  const body = new URLSearchParams(fields);
  for (const [key, value] of Object.entries(product)) body.set('products[0][' + key + ']', value);
  body.set('signature', prodamusSignature({ ...fields, products: [product] }, config.PRODAMUS_SECRET_KEY));

  let link: URL;
  try {
    const response = await fetch(config.PRODAMUS_FORM_URL + '/', {
      method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error();
    link = new URL((await response.text()).trim());
  } catch {
    throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Prodamus could not create a payment link');
  }
  if (![config.PRODAMUS_FORM_URL, 'https://payform.ru'].includes(link.origin)
    || link.protocol !== 'https:' || link.username || link.password || link.pathname === '/' || link.href.length > 2048) {
    throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Invalid Prodamus payment link');
  }
  // do=link returns only the short URL. The signed notification supplies the provider's order_id.
  return { externalId: null, checkoutUrl: link.href, metadata: { paymentMethod: 'SBP' } };
}

// Default merchant notifications may use PHP form fields such as products[0][price].
function parseForm(body: Buffer): Record<string, unknown> {
  const root: Record<string, unknown> = Object.create(null);
  for (const [field, value] of new URLSearchParams(body.toString())) {
    if (!/^[\w-]+(?:\[[\w-]+\]){0,10}$/.test(field)) throw invalid();
    const path = field.replaceAll(']', '').split('[');
    let node = root;
    for (const [i, key] of path.entries()) {
      if (Array.isArray(node) && (!/^(0|[1-9]\d{0,2})$/.test(key) || Number(key) > node.length)) throw invalid();
      const next = path[i + 1];
      if (!next) {
        if (Object.hasOwn(node, key)) throw invalid();
        node[key] = value;
      } else {
        const array = /^\d+$/.test(next);
        const child: unknown = node[key] ??= array ? [] : Object.create(null);
        if (!child || typeof child !== 'object' || Array.isArray(child) !== array) throw invalid();
        node = child as Record<string, unknown>;
      }
    }
  }
  return root;
}

const notification = z.object({
  payment_status: z.string().min(1),
  order_num: z.string().uuid(),
  order_id: z.union([z.string(), z.int().positive()]).transform(String).pipe(z.string().regex(/^[1-9]\d{0,34}$/)),
  currency: z.string().toLowerCase().pipe(z.literal('rub')),
  sum: z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,20}(?:\.\d{1,8})?$/)),
  domain: z.string().optional(),
  demo_mode: z.union([z.literal('1'), z.literal('0'), z.literal(1), z.literal(0), z.boolean(), z.literal('')]).optional(),
});

export function verifyProdamusResult(input: unknown, sign: unknown) {
  if (!prodamusConfigured()) throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Prodamus is not configured');
  if (typeof sign !== 'string' || !/^[a-f0-9]{64}$/i.test(sign)) throw invalid();
  const payload = Buffer.isBuffer(input) ? parseForm(input) : input;
  const matches = (key: string) => timingSafeEqual(Buffer.from(prodamusSignature(payload, key), 'hex'), Buffer.from(sign, 'hex'));
  const testPayment = config.PRODAMUS_TEST_MODE && config.NODE_ENV !== 'production';
  if (!matches(config.PRODAMUS_SECRET_KEY) && !(testPayment && matches(config.PRODAMUS_SECRET_KEY + 'demo'))) throw invalid();

  const parsed = notification.safeParse(payload);
  if (!parsed.success) throw invalid();
  const fields = parsed.data;
  const domain = fields.domain?.toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
  if (domain && domain !== new URL(config.PRODAMUS_FORM_URL).hostname) throw invalid();
  if (!testPayment && [true, 1, '1'].includes(fields.demo_mode ?? false)) throw invalid();
  if (fields.payment_status !== 'success') return null;
  return { orderId: fields.order_num, externalId: fields.order_id, currency: fields.currency,
    amount: new Decimal(fields.sum), testPayment };
}
