'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { useConsent } from '@/components/analytics/consent-provider';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';

/**
 * The cookie-consent banner. Fixed to the bottom of the viewport, non-modal,
 * with two equal-prominence outline buttons (no filled "default" and no close
 * X, so neither choice reads as the expected one).
 */
export function ConsentBanner({ autoFocus = false }: { autoFocus?: boolean }) {
  const { decide, summaryBarVisible } = useConsent();
  const acceptRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (autoFocus) acceptRef.current?.focus();
  }, [autoFocus]);

  return (
    <div
      role="region"
      aria-label="Evästeasetukset"
      className={cn(
        'fixed inset-x-0 z-[45] border-t bg-card text-card-foreground shadow-[0_-4px_12px_rgba(0,0,0,0.06)]',
        // Sit above the StickySummaryBar (lg:hidden) on mobile when it is open.
        summaryBarVisible ? 'max-lg:bottom-[calc(4rem+env(safe-area-inset-bottom))]' : 'bottom-0',
      )}
    >
      <div className="mx-auto flex w-full max-w-[1280px] flex-col items-stretch gap-2 px-3 py-[0.6rem] sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-4 sm:py-[0.85rem]">
        <p className="text-sm sm:max-w-[64ch]">
          <span className="hidden sm:inline">
            Käytämme analytiikkaevästeitä (Google Analytics, Google Tag Manager) vain
            suostumuksellasi. Voit hyväksyä tai hylätä ne.{' '}
            <Link
              href="/tietosuoja"
              className="text-primary underline underline-offset-2 hover:decoration-2"
            >
              Lue lisää
            </Link>
          </span>
          <span className="sm:hidden">
            Käytämme analytiikkaevästeitä vain suostumuksellasi.{' '}
            <Link
              href="/tietosuoja"
              className="text-primary underline underline-offset-2 hover:decoration-2"
            >
              Lue lisää
            </Link>
          </span>
        </p>
        <div className="flex shrink-0 gap-2">
          <Button
            ref={acceptRef}
            variant="outline"
            onClick={() => decide('granted')}
            className="min-h-11 flex-1 min-w-0 sm:min-h-0 sm:min-w-[6.5rem] sm:flex-none"
          >
            Hyväksy
          </Button>
          <Button
            variant="outline"
            onClick={() => decide('denied')}
            className="min-h-11 flex-1 min-w-0 sm:min-h-0 sm:min-w-[6.5rem] sm:flex-none"
          >
            Hylkää
          </Button>
        </div>
      </div>
    </div>
  );
}
