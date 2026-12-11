import { z } from 'zod';

// SHA-256 of apps/web/src/content/offer.md (UTF-8). Keep in sync with offer-version.json.
export const CHECKOUT_OFFER_VERSION = '2026-12-11.1';
export const CHECKOUT_OFFER_SHA256 = '1a22649fb69170f092fa6998cc12cf9c376b280781860483a543ec7985381b27';

export const checkoutOfferSchema = z.object({
  offerAccepted: z.literal(true),
  offerVersion: z.literal(CHECKOUT_OFFER_VERSION),
});

export type CheckoutOfferAcceptance = z.infer<typeof checkoutOfferSchema>;
