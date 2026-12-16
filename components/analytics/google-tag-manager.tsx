import Script from 'next/script';
import type { ConsentValue } from '@/lib/analytics';

// `beforeInteractive` is the documented App Router way to run the Consent Mode
// default before the GTM container; the lint rule only knows about pages/_document.
/* eslint-disable @next/next/no-before-interactive-script-outside-document */

type GoogleTagManagerProps = {
  gtmId: string;
  consent: ConsentValue | null;
};

/**
 * Server component that emits the Consent Mode v2 default and the GTM loader.
 * `gtmId` is validated with `isValidGtmId` before this renders, so interpolating
 * it into the inline scripts is safe.
 */
export function GoogleTagManager({ gtmId, consent }: GoogleTagManagerProps) {
  const id = gtmId.trim();
  const analyticsStorage = consent === 'granted' ? 'granted' : 'denied';

  const consentDefault = [
    'window.dataLayer = window.dataLayer || [];',
    'function gtag(){dataLayer.push(arguments);}',
    'window.gtag = gtag;',
    "gtag('consent', 'default', {",
    "  ad_storage: 'denied',",
    "  ad_user_data: 'denied',",
    "  ad_personalization: 'denied',",
    `  analytics_storage: '${analyticsStorage}',`,
    '  wait_for_update: 500',
    '});',
  ].join('\n');

  const gtmLoader = `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${id}');`;

  return (
    <>
      <Script
        id="gtm-consent-default"
        strategy="beforeInteractive"
        dangerouslySetInnerHTML={{ __html: consentDefault }}
      />
      <Script
        id="gtm-loader"
        strategy="afterInteractive"
        dangerouslySetInnerHTML={{ __html: gtmLoader }}
      />
      {consent === 'granted' ? (
        <noscript
          dangerouslySetInnerHTML={{
            __html: `<iframe src="https://www.googletagmanager.com/ns.html?id=${id}" height="0" width="0" style="display:none;visibility:hidden"></iframe>`,
          }}
        />
      ) : null}
    </>
  );
}
