'use client';

import Link from 'next/link';
import type { MouseEvent, ReactNode } from 'react';
import { useConsent } from '@/components/analytics/consent-provider';

type ConsentSettingsLinkProps = {
  children: ReactNode;
  className?: string;
};

/**
 * Footer link that reopens the consent banner. It is a real link to
 * /tietosuoja, enhanced with JS: without JS it still reaches the page where the
 * choice can be changed.
 */
export function ConsentSettingsLink({ children, className }: ConsentSettingsLinkProps) {
  const { openBanner } = useConsent();

  return (
    <Link
      href="/tietosuoja"
      className={className}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
          return;
        event.preventDefault();
        openBanner();
      }}
    >
      {children}
    </Link>
  );
}
