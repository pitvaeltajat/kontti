'use client';

import { useEffect, useRef } from 'react';
import { centsToEuros, trackEcommerce, type AnalyticsItem } from '@/lib/analytics';

/**
 * Fires a GA4 `purchase` event once per order. Deduplicated across reloads via
 * `sessionStorage`, so a buyer refreshing the confirmation page does not count
 * the order twice. Renders nothing.
 */
export function PurchaseEvent({
  transactionId,
  valueCents,
  items,
}: {
  transactionId: string;
  valueCents: number;
  items: AnalyticsItem[];
}) {
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current) return;
    fired.current = true;

    const key = `kontti_purchase_${transactionId}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, '1');
    } catch {
      // Storage can be unavailable (private mode, blocked cookies). Fall
      // through and fire once for this mount rather than dropping the event.
    }

    trackEcommerce('purchase', {
      transaction_id: transactionId,
      currency: 'EUR',
      value: centsToEuros(valueCents),
      items,
    });
  }, [transactionId, valueCents, items]);

  return null;
}
