import Stripe from 'stripe';
import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { createProdamusCheckout } from './prodamus.js';

export type PaymentProviderName = 'prodamus' | 'mock';

export interface CheckoutOrder {
  id: string;
  amount: string;
  currency: string;
  productName: string;
  userEmail: string;
  reservedUntil: Date;
}

export interface CheckoutResult {
  externalId: string;
  checkoutUrl: string;
  metadata?: Record<string, unknown>;
}

const stripe = config.STRIPE_SECRET_KEY ? new Stripe(config.STRIPE_SECRET_KEY, { timeout: 20_000 }) : null;

export async function createCheckout(
  provider: PaymentProviderName,
  order: CheckoutOrder,
): Promise<CheckoutResult> {
  if (provider === 'prodamus') return createProdamusCheckout(order);
  if (provider === 'mock') {
    if (!config.ALLOW_MOCK_PAYMENTS || config.NODE_ENV === 'production') {
      throw new AppError(400, 'PAYMENT_PROVIDER_DISABLED', 'Mock payments are disabled');
    }
    return {
      externalId: `mock_${order.id}`,
      checkoutUrl: `${config.PUBLIC_APP_URL}/dashboard/orders/${order.id}`,
      metadata: { mode: 'mock' },
    };
  }

  throw new AppError(400, 'PAYMENT_PROVIDER_DISABLED', 'This payment method is no longer available');
}

export function parseStripeWebhook(rawBody: Buffer, signature: string): Stripe.Event {
  if (!stripe || !config.STRIPE_WEBHOOK_SECRET) {
    throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Stripe webhook is not configured');
  }
  try {
    return stripe.webhooks.constructEvent(rawBody, signature, config.STRIPE_WEBHOOK_SECRET);
  } catch {
    throw new AppError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Invalid Stripe webhook signature');
  }
}
