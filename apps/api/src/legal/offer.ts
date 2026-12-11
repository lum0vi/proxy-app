import { z } from 'zod';

// SHA-256 of apps/web/src/content/offer.md (UTF-8). Keep in sync with offer-version.json.
export const CHECKOUT_OFFER_VERSION = '2026-12-11.2';
export const CHECKOUT_OFFER_SHA256 = '937d4f00fec04898be1b84021199ba1f64ba9daf9a98f013b92bc15c78ded925';

export const checkoutOfferSchema = z.object({
  offerAccepted: z.literal(true),
  offerVersion: z.literal(CHECKOUT_OFFER_VERSION),
});

export type CheckoutOfferAcceptance = z.infer<typeof checkoutOfferSchema>;
