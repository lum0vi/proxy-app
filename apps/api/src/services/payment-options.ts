import { config } from '../config.js';

export function robokassaConfigured() {
  return Boolean(config.ROBOKASSA_MERCHANT_LOGIN && config.ROBOKASSA_PASSWORD_1 && config.ROBOKASSA_PASSWORD_2);
}

export function prodamusConfigured() {
  return Boolean(config.PRODAMUS_PAYMENT_URL && config.PRODAMUS_SECRET_KEY && config.PRODAMUS_SYS);
}

// Keep the SBP option visible in the UI while credentials are being configured,
// but never reserve stock or issue an unusable invoice before they are complete.
export function availablePaymentMethods() {
  return config.paymentMethods.filter(method => (method !== 'prodamus' || prodamusConfigured())
    && (method !== 'robokassa' || robokassaConfigured()));
}

// Keep historical orders accessible without publishing old payment instructions.
export function visibleOrder(order: Record<string, unknown>) {
  const archived = order.currency === 'USDT' || ['ton', 'nowpayments'].includes(String(order.paymentProvider));
  if (config.CRYPTO_PAYMENTS_ENABLED || !archived) return order;
  return { ...order, paymentProvider: 'archived', amount: null, currency: null, externalId: null, checkoutUrl: null, metadata: {} };
}
