'use client';

import { useEffect, useRef } from 'react';
import { buildReservationParams, trackEvent } from '@/lib/analytics';
import type { KammiTier } from '@/lib/kammi';

/**
 * Fires a GA4 `reservation` event once per Kammi booking.
 * Deduplicated across reloads via `sessionStorage`, so a guest refreshing the
 * confirmation page does not count the booking twice. Renders nothing.
 */
export function ReservationEvent({
  transactionId,
  valueCents,
  nights,
  checkIn,
  checkOut,
  tier,
}: {
  transactionId: string;
  valueCents: number;
  nights: number;
  checkIn: string;
  checkOut: string;
  tier: KammiTier;
}) {
  const fired = useRef<string | null>(null);

  useEffect(() => {
    if (fired.current === transactionId) return;
    fired.current = transactionId;

    const key = `kontti_reservation_${transactionId}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, '1');
    } catch {
      // Storage can be unavailable (private mode, blocked cookies). Fall
      // through and fire once for this mount rather than dropping the event.
    }

    trackEvent(
      'reservation',
      buildReservationParams({ transactionId, valueCents, nights, checkIn, checkOut, tier }),
    );
  }, [transactionId, valueCents, nights, checkIn, checkOut, tier]);

  return null;
}
