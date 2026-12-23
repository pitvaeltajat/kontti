import type { NextConfig } from 'next';

// Uploaded item images live in the S3 bucket behind
// NEXT_PUBLIC_KAUPPA_ITEM_PHOTOS_URL; allow its host for next/image.
const photosUrl = process.env.NEXT_PUBLIC_KAUPPA_ITEM_PHOTOS_URL;
const photosHost = photosUrl ? new URL(photosUrl).hostname : undefined;

const nextConfig: NextConfig = {
  // Version-skew protection without Vercel's premium Skew Protection. Vercel
  // injects NEXT_DEPLOYMENT_ID (the deployment's dpl_ id) at build time when
  // "Enable access to System Environment Variables" is on, regardless of the
  // Skew Protection toggle; the premium feature only adds server-side routing
  // on ?dpl=. VERCEL_DEPLOYMENT_ID is the same value as a documented system
  // env var, and VERCEL_GIT_COMMIT_SHA covers builds where neither is set.
  // Order matters: on a Vercel build Next throws if this value differs from
  // NEXT_DEPLOYMENT_ID, so NEXT_DEPLOYMENT_ID must stay first.
  deploymentId:
    process.env.NEXT_DEPLOYMENT_ID ||
    process.env.VERCEL_DEPLOYMENT_ID ||
    process.env.VERCEL_GIT_COMMIT_SHA,
  // Item photos can point anywhere, but in the seeded catalog some point at
  // Holvi's CDN because that is where the current shop keeps them.
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'cdn.holvi.com' },
      { protocol: 'https', hostname: '**.kuvat.fi' },
      ...(photosHost ? [{ protocol: 'https' as const, hostname: photosHost }] : []),
    ],
  },
  async redirects() {
    return [
      { source: '/admin/asetukset', destination: '/admin/settings', permanent: true },
      {
        source: '/admin/asetukset/:path*',
        destination: '/admin/settings/:path*',
        permanent: true,
      },
      {
        source: '/admin/kammi/asetukset',
        destination: '/admin/kammi/settings',
        permanent: true,
      },
      { source: '/admin/loki', destination: '/admin/audit', permanent: true },
      { source: '/admin/loki/:path*', destination: '/admin/audit/:path*', permanent: true },
      { source: '/tietosuoja', destination: '/privacy', permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        ],
      },
    ];
  },
};

export default nextConfig;
