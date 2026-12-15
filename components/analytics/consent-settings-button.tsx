'use client';

import type { ReactNode } from 'react';
import { useConsent } from '@/components/analytics/consent-provider';
import { Button } from '@/components/ui/button';

type ConsentSettingsButtonProps = {
  children?: ReactNode;
};

/** Button that reopens the consent banner, used on /tietosuoja. */
export function ConsentSettingsButton({ children = 'Evästeasetukset' }: ConsentSettingsButtonProps) {
  const { openBanner } = useConsent();

  return (
    <Button type="button" variant="outline" onClick={openBanner}>
      {children}
    </Button>
  );
}
