import Stripe from 'stripe';

export const CHECKOUT_PAYMENT_METHOD_TYPES = [
  'card',
  'mobilepay',
  'pay_by_bank',
] as const satisfies readonly Stripe.Checkout.SessionCreateParams.AllowedPaymentMethodType[];

/**
 * The Stripe client for server-side calls (Checkout Sessions, webhook
 * verification). A restricted live key in production, sandbox keys elsewhere.
 */
export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error('STRIPE_SECRET_KEY ei ole asetettu.');
  }
  return new Stripe(key);
}
