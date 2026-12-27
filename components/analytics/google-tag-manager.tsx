import Script from 'next/script';
import type { ConsentValue } from '@/lib/analytics';

// `beforeInteractive` is the documented App Router way to run the Consent Mode
// default before the GTM container; the lint rule only knows about pages/_document.
/* eslint-disable @next/next/no-before-interactive-script-outside-document */

type GoogleTagManagerProps = {
  gtmId: string;
  consent: ConsentValue | null;
  /**
   * Token-free path to report instead of the real URL. Set on pages whose URL
   * path carries a bearer token, so GTM's `page_location` never leaks it.
   */
  pagePath?: string | null;
};

/**
 * Server component that emits the Consent Mode v2 default and the GTM loader.
 * `gtmId` is validated with `isValidGtmId` before this renders, so interpolating
 * it into the inline scripts is safe.
 */
export function GoogleTagManager({ gtmId, consent, pagePath }: GoogleTagManagerProps) {
  const id = gtmId.trim();
  const analyticsStorage = consent === 'granted' ? 'granted' : 'denied';

  // Pushed before the GTM loader so the container reads the token-free path as
  // its Page URL/Page Path, and GA never sees the bearer token.
  //
  // IMPORTANT: this only works if the GTM container maps `page_location` and
  // `page_path` from the dataLayer. If it reads the browser URL instead, GA
  // ignores this override and the `orderAccessToken` in the real path leaks to
  // Google. The container must be configured accordingly.
  const redactedPage = pagePath
    ? [
        'window.dataLayer = window.dataLayer || [];',
        'window.dataLayer.push({',
        `  page_path: ${JSON.stringify(pagePath)},`,
        `  page_location: window.location.origin + ${JSON.stringify(pagePath)}`,
        '});',
      ].join('\n')
    : null;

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
      {redactedPage ? (
        <Script
          id="gtm-page-path"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: redactedPage }}
        />
      ) : null}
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
