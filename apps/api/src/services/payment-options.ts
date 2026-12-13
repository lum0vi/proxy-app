import { config, hasProdamusCredentials } from '../config.js';

export function prodamusConfigured() {
  return hasProdamusCredentials(config);
}

// Keep the SBP option visible in the UI while credentials are being configured,
// but never reserve stock or issue an unusable invoice before they are complete.
export function availablePaymentMethods() {
  return config.paymentMethods.filter(method => method !== 'prodamus' || prodamusConfigured());
}
