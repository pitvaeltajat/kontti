'use client';

import { useEffect, useRef } from 'react';
import { trackEcommerce, type AnalyticsItem } from '@/lib/analytics';

/**
 * Fires a GA4 `view_item_list` event once per mount for a rendered list of
 * items. Renders nothing; the list itself is rendered by the page.
 */
export function ViewItemList({ listName, items }: { listName: string; items: AnalyticsItem[] }) {
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current || items.length === 0) return;
    fired.current = true;
    trackEcommerce('view_item_list', { item_list_name: listName, items });
  }, [listName, items]);

  return null;
}
