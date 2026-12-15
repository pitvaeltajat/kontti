'use client';

import { useEffect, useRef } from 'react';
import { trackEcommerce, type AnalyticsItem } from '@/lib/analytics';

/**
 * Fires a GA4 `view_item` event once per mount for a single item detail page.
 * Renders nothing.
 */
export function ViewItem({ item }: { item: AnalyticsItem }) {
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    trackEcommerce('view_item', {
      currency: 'EUR',
      value: item.price * item.quantity,
      items: [item],
    });
  }, [item]);

  return null;
}
