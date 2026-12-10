import { z } from 'zod';

// SHA-256 of apps/web/src/content/offer.md (UTF-8). Keep in sync with offer-version.json.
export const CHECKOUT_OFFER_VERSION = '2026-12-10.1';
export const CHECKOUT_OFFER_SHA256 = 'f22793396e268862db291c49e31f4ac03f6fde2df8463860720499b8210d03b5';

export const checkoutOfferSchema = z.object({
  offerAccepted: z.literal(true),
  offerVersion: z.literal(CHECKOUT_OFFER_VERSION),
});

export type CheckoutOfferAcceptance = z.infer<typeof checkoutOfferSchema>;
