export type CartPaymentDecision =
  | { blocked: 'price_unknown' }
  | { method: 'invoice' | 'deferred_event' | 'card' };

export function resolveCartPaymentMethod(input: {
  invoiceFlow: boolean;
  priceUnknown: boolean;
  totalCents: number;
  deferred: boolean;
}): CartPaymentDecision {
  if (input.invoiceFlow && input.priceUnknown) return { blocked: 'price_unknown' };
  if (input.invoiceFlow && input.totalCents > 0) return { method: 'invoice' };
  if (input.deferred) return { method: 'deferred_event' };
  return { method: 'card' };
}
