'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { updateConsent, writeConsentCookie, type ConsentValue } from '@/lib/analytics';
import { ConsentBanner } from '@/components/analytics/consent-banner';

type ConsentContextValue = {
  consent: ConsentValue | null;
  bannerOpen: boolean;
  summaryBarVisible: boolean;
  setSummaryBarVisible: (visible: boolean) => void;
  openBanner: () => void;
  decide: (value: ConsentValue) => void;
};

const ConsentContext = createContext<ConsentContextValue | null>(null);

export function useConsent(): ConsentContextValue {
  const context = useContext(ConsentContext);
  if (!context) throw new Error('useConsent must be used within a ConsentProvider');
  return context;
}

type ConsentProviderProps = {
  initialConsent: ConsentValue | null;
  analyticsEnabled: boolean;
  children: ReactNode;
};

/**
 * Owns the consent state for the whole app. The banner opens automatically on
 * the first visit (no cookie yet) and can be reopened from the footer or
 * /tietosuoja. The fixed StickySummaryBar registers itself so the banner can
 * sit above it on mobile.
 */
export function ConsentProvider({
  initialConsent,
  analyticsEnabled,
  children,
}: ConsentProviderProps) {
  const [consent, setConsent] = useState<ConsentValue | null>(initialConsent);
  const [bannerOpen, setBannerOpen] = useState(analyticsEnabled && initialConsent === null);
  const [focusBanner, setFocusBanner] = useState(false);
  const [summaryBarVisible, setSummaryBarVisible] = useState(false);
  // The element that opened the banner, so focus can be restored on close.
  const openerRef = useRef<HTMLElement | null>(null);

  const openBanner = useCallback(() => {
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBannerOpen(true);
    setFocusBanner(true);
  }, []);

  const decide = useCallback((value: ConsentValue) => {
    writeConsentCookie(value);
    updateConsent(value);
    setConsent(value);
    setBannerOpen(false);
    const opener = openerRef.current;
    if (opener && document.contains(opener)) opener.focus();
    openerRef.current = null;
  }, []);

  const value = useMemo<ConsentContextValue>(
    () => ({ consent, bannerOpen, summaryBarVisible, setSummaryBarVisible, openBanner, decide }),
    [consent, bannerOpen, summaryBarVisible, openBanner, decide],
  );

  return (
    <ConsentContext.Provider value={value}>
      {children}
      {bannerOpen ? <ConsentBanner autoFocus={focusBanner} /> : null}
    </ConsentContext.Provider>
  );
}
