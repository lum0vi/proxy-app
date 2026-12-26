import { config, hasProdamusCredentials } from '../config.js';

export function testPaymentAllowed(provider: string) {
  if (config.NODE_ENV === 'production') return false;
  return provider === 'mock' ? config.ALLOW_MOCK_PAYMENTS : provider === 'prodamus' && config.PRODAMUS_TEST_MODE;
}

export function prodamusConfigured() {
  return hasProdamusCredentials(config);
}

// Keep the SBP option visible in the UI while credentials are being configured,
// but never reserve stock or issue an unusable invoice before they are complete.
export function availablePaymentMethods() {
  return config.paymentMethods.filter(method => method === 'mock' ? testPaymentAllowed(method) : method === 'prodamus' && prodamusConfigured());
}

// Keep historical orders accessible without publishing old payment instructions.
export function visibleOrder(order: Record<string, unknown>) {
  if (['prodamus', 'mock', 'admin_grant', 'stripe', 'yookassa'].includes(String(order.paymentProvider))) return order;
  return { ...order, paymentProvider: 'archived', amount: null, currency: null, externalId: null, checkoutUrl: null, metadata: {} };
}
