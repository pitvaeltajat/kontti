'use client';

import { useEffect } from 'react';
import { cartStore, consumeCartClearRequest } from '@/lib/cart';

export function ClearCartOnSuccess({ clear = true }: { clear?: boolean }) {
  useEffect(() => {
    const requested = consumeCartClearRequest();
    if (requested && clear) cartStore.clear();
  }, [clear]);

  return null;
}
