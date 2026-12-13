import { Decimal } from 'decimal.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import { paymentEvents } from '../observability/metrics.js';
import { markOrderPaid, tryFulfillPaidOrder } from '../services/orders.js';
import { parseStripeWebhook } from '../services/payments.js';
import { decodeProdamusBody, ProdamusNotificationError, verifyProdamusNotification } from '../services/prodamus.js';

interface PaymentOrder {
  status: string;
  externalId: string | null;
  currency: string;
  amount: string;
  metadata: Record<string, unknown>;
}

interface PaymentConfirmation {
  orderId: string;
  externalId: string;
  amount: Decimal;
  currency: string;
  testPayment?: boolean;
  merchantDomain?: string;
  providerPaymentId?: string;
}

const uuid = z.string().uuid();
const paymentMismatch = () => new AppError(400, 'PAYMENT_MISMATCH', 'Payment ID, currency, or amount does not match the order');

async function processEvent(
  provider: 'prodamus' | 'stripe',
  eventId: string,
  eventType: string,
  confirmation: PaymentConfirmation | null,
): Promise<boolean> {
  const status = confirmation ? 'PROCESSED' : 'IGNORED';
  const processed = await sql.begin(async (transaction) => {
    let order: PaymentOrder | undefined;
    if (confirmation) {
      [order] = await transaction<PaymentOrder[]>`
        SELECT status, external_id, currency, amount::text, metadata
        FROM orders WHERE id = ${confirmation.orderId} AND payment_provider = ${provider} FOR UPDATE
      `;
      if (!order) throw paymentMismatch();
      if (!order.externalId) throw new AppError(503, 'CHECKOUT_NOT_RECORDED', 'Checkout is not recorded yet; retry this event');
      if (order.externalId !== confirmation.externalId || order.currency.toLowerCase() !== confirmation.currency
        || !confirmation.amount.eq(order.amount)) throw paymentMismatch();
      if (provider === 'prodamus' && (order.metadata.testPayment !== confirmation.testPayment
        || order.metadata.merchantDomain !== confirmation.merchantDomain
        || (order.metadata.providerPaymentId !== undefined && order.metadata.providerPaymentId !== confirmation.providerPaymentId))) {
        throw paymentMismatch();
      }
    }
    // Recording a verified event and transitioning its order must commit together.
    // Keep only the metadata needed to reconcile a delivery, not the provider's raw payload.
    const claimed = await transaction<{ id: string }[]>`
      INSERT INTO payment_events (provider, event_id, status, payload, processed_at)
      VALUES (${provider}, ${eventId}, ${status}, ${sql.json({
        type: eventType, orderId: confirmation?.orderId ?? null, externalId: confirmation?.externalId ?? null,
      })}, now())
      ON CONFLICT (provider, event_id) DO UPDATE SET status = EXCLUDED.status,
        payload = EXCLUDED.payload, processed_at = now(), error = NULL
      WHERE payment_events.status IN ('FAILED', 'RECEIVED')
      RETURNING id
    `;
    if (claimed.length === 0) {
      // A repeated Prodamus payment ID is valid only for the original order.
      if (provider === 'prodamus' && confirmation && order?.metadata.providerPaymentId !== confirmation.providerPaymentId) {
        const [original] = await transaction`SELECT id FROM payment_events
          WHERE provider = 'prodamus' AND event_id = ${eventId} AND payload->>'orderId' = ${confirmation.orderId}`;
        if (!original) throw paymentMismatch();
      }
      return { processed: false, fulfill: false };
    }
    if (!confirmation || !order) return { processed: true, fulfill: false };
    // A delayed confirmation must not re-open an order already refunded.
    if (order.status === 'REFUNDED') return { processed: true, fulfill: false };
    if (confirmation.providerPaymentId) await transaction`UPDATE orders SET metadata = metadata ||
      ${transaction.json({ providerPaymentId: confirmation.providerPaymentId })} WHERE id = ${confirmation.orderId}`;
    await markOrderPaid(confirmation.orderId, transaction);
    return { processed: true, fulfill: order.status !== 'FULFILLED' };
  });
  if (processed.processed) paymentEvents.inc({ provider, status: status.toLowerCase() });
  if (processed.fulfill && confirmation) await tryFulfillPaidOrder(confirmation.orderId);
  return processed.processed;
}

const payableStripeEvents = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);

export async function webhookRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/webhooks/prodamus', { bodyLimit: 65_536 }, async (request, reply) => {
    try {
      const body = await decodeProdamusBody(request.body, request.headers['content-type']);
      const event = verifyProdamusNotification(body, request.headers.sign);
      const processed = await processEvent('prodamus', `${event.paymentId}:${event.status}`, event.status, event.confirmation);
      request.log.info({ orderId: event.confirmation?.orderId, status: event.status, processed }, 'Prodamus notification accepted');
    } catch (error) {
      if (error instanceof AppError) {
        request.log.warn({
          reason: error instanceof ProdamusNotificationError ? error.reason : error.code,
          format: Buffer.isBuffer(request.body) ? 'buffer' : typeof request.body,
        }, 'Prodamus notification rejected');
      }
      throw error;
    }
    return reply.type('text/plain; charset=utf-8').send('success');
  });
  app.post('/api/webhooks/stripe', { config: { rawBody: true } }, async (request) => {
    const signature = request.headers['stripe-signature'];
    if (typeof signature !== 'string' || !request.rawBody) throw new AppError(400, 'INVALID_WEBHOOK', 'Missing Stripe signature or raw body');
    const event = parseStripeWebhook(Buffer.isBuffer(request.rawBody) ? request.rawBody : Buffer.from(request.rawBody), signature);
    let confirmation: PaymentConfirmation | null = null;
    if (payableStripeEvents.has(event.type)) {
      const session = event.data.object as { id: string; mode: string; payment_status: string;
        metadata?: Record<string, string>; client_reference_id?: string; amount_total: number | null; currency: string | null };
      if (session.payment_status === 'paid') {
        const orderId = session.metadata?.orderId ?? session.client_reference_id;
        if (!uuid.safeParse(orderId).success || session.mode !== 'payment' || !session.id || !session.currency
          || session.amount_total === null || !Number.isSafeInteger(session.amount_total) || session.amount_total <= 0) throw paymentMismatch();
        confirmation = {
          orderId: orderId!, externalId: session.id, currency: session.currency.toLowerCase(),
          amount: new Decimal(session.amount_total).div(100),
        };
      }
    }
    const processed = await processEvent('stripe', event.id, event.type, confirmation);
    return { received: true, ...(!processed && { duplicate: true }) };
  });
}
