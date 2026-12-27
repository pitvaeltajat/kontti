import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { getUserRole } from '@/lib/admin';
import { getSession } from '@/lib/session';
import { CONSENT_COOKIE, isConsentValue, isValidGtmId, redactTokenPath } from '@/lib/analytics';
import { GoogleTagManager } from '@/components/analytics/google-tag-manager';
import { ConsentProvider } from '@/components/analytics/consent-provider';
import { SiteHeader } from '@/components/site-header';
import { SiteFooter } from '@/components/site-footer';
import { ToastProvider } from '@/components/ui/toast';
import '@/styles/globals.css';

// The catalog is read from Postgres on every request, so nothing here is
// prerendered at build time (the build server has no database).
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'https://kontti.pitva.fi'),
  title: {
    default: 'Kontti · Pitkäjärven Vaeltajat',
    template: '%s · Kontti',
  },
  description:
    'Pitkäjärven Vaeltajien tuotteet ja tapahtumailmoittautumiset samassa paikassa. Tilaa huiveja, merkkejä ja muita PitVa-tuotteita tai ilmoittaudu tapahtumiin.',
  openGraph: {
    type: 'website',
    locale: 'fi_FI',
    siteName: 'Kontti · Pitkäjärven Vaeltajat',
    title: 'Kontti · Pitkäjärven Vaeltajat',
    description: 'Pitkäjärven Vaeltajien nettikauppa ja ilmoittautumisportaali.',
    url: '/',
    images: [
      { url: '/opengraph-image', width: 1200, height: 630, alt: 'Kontti · Pitkäjärven Vaeltajat' },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Kontti · Pitkäjärven Vaeltajat',
    description: 'Pitkäjärven Vaeltajien nettikauppa ja ilmoittautumisportaali.',
    images: ['/opengraph-image'],
  },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  const email = session?.user?.email ?? null;
  // Read the role from kontti's own database, not the session token. A shared
  // .pitva.fi cookie from another pitva app carries that app's role claim.
  const role = email ? await getUserRole(email) : null;

  const pathname = (await headers()).get('x-pathname') ?? '';

  const gtmId = process.env.NEXT_PUBLIC_GTM_ID;
  const isAdmin = pathname.startsWith('/admin');
  // The cancellation link carries a bearer token in the URL path, so the GTM
  // container must not load at all on `/event-cancel/<token>`: skipping it
  // guarantees the token never reaches Google, regardless of the container's
  // own tag configuration.
  const isCancellationRoute = pathname.startsWith('/event-cancel/');
  const isProductionDeploy =
    process.env.VERCEL_ENV != null
      ? process.env.VERCEL_ENV === 'production'
      : process.env.NODE_ENV === 'production';
  const analyticsEnabled =
    !isAdmin && !isCancellationRoute && isProductionDeploy && isValidGtmId(gtmId);
  const rawConsent = (await cookies()).get(CONSENT_COOKIE)?.value;
  const consent = isConsentValue(rawConsent) ? rawConsent : null;

  return (
    <html lang="fi">
      <body>
        {analyticsEnabled && (
          // On `/event-payment/<token>` the token is redacted by passing a
          // token-free path that GTM pushes onto the dataLayer before the loader
          // runs. This only hides the `orderAccessToken` if the GTM container
          // maps `page_location`/`page_path` from the dataLayer; otherwise GA
          // falls back to the real URL and the token still leaks.
          <GoogleTagManager
            gtmId={gtmId!}
            consent={consent}
            pagePath={redactTokenPath(pathname)}
          />
        )}
        <ConsentProvider initialConsent={consent} analyticsEnabled={analyticsEnabled}>
          <ToastProvider>
            <div className="flex min-h-screen flex-col">
              <a
                href="#main-content"
                className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-md focus:ring-2 focus:ring-ring"
              >
                Siirry sisältöön
              </a>
              <SiteHeader role={role ?? undefined} signedIn={email !== null} pathname={pathname} />
              <main id="main-content" className="flex-1">
                {children}
              </main>
              <SiteFooter />
            </div>
          </ToastProvider>
        </ConsentProvider>
      </body>
    </html>
  );
}
