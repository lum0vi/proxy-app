import { z } from 'zod';

// SHA-256 of apps/web/src/content/offer.md (UTF-8). Keep in sync with offer-version.json.
export const CHECKOUT_OFFER_VERSION = '2026-12-12.1';
export const CHECKOUT_OFFER_SHA256 = '27b7f637b4bae2e023755ae91259d5a6f5ba825df717be251c1d8ed56449e228';

export const checkoutOfferSchema = z.object({
  offerAccepted: z.literal(true),
  offerVersion: z.literal(CHECKOUT_OFFER_VERSION),
});

export type CheckoutOfferAcceptance = z.infer<typeof checkoutOfferSchema>;
