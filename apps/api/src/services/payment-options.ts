import { config } from '../config.js';

export function robokassaConfigured() {
  return Boolean(config.ROBOKASSA_MERCHANT_LOGIN && config.ROBOKASSA_PASSWORD_1 && config.ROBOKASSA_PASSWORD_2);
}

// Keep the SBP option visible in the UI while credentials are being configured,
// but never reserve stock or issue an unusable invoice before they are complete.
export function availablePaymentMethods() {
  return config.paymentMethods.filter(method => method !== 'robokassa' || robokassaConfigured());
}
