import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import type { NextConfig } from 'next';

// Monorepo: the single source of truth is the repo-root .env, but Next only reads apps/web/.env*.
// Pull the public Google client id from the root file when it is not already in the environment.
function rootEnvValue(key: string): string {
  if (process.env[key]) return process.env[key] as string;
  const file = resolve(__dirname, '../../.env');
  if (!existsSync(file)) return '';
  const line = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.trim().startsWith(`${key}=`));
  return line ? line.trim().slice(key.length + 1).trim().replace(/^["']|["']$/g, '') : '';
}

// Security headers. The enforced policy only blocks things no page here does (framing, <base> hijack, plugins,
// cross-site form posts). The full script/connect policy ships as Report-Only so it can be tightened from real
// violation reports without risking a broken page.
const apiOrigin = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').origin;
  } catch {
    return 'http://localhost:4000';
  }
})();
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(self)' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=15552000; includeSubDomains' },
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self' https://formspree.io",
  },
  {
    key: 'Content-Security-Policy-Report-Only',
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://accounts.google.com https://checkout.razorpay.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
      "img-src 'self' data: https:",
      "font-src 'self' data: https://fonts.gstatic.com",
      "connect-src 'self' " + apiOrigin + " https://accounts.google.com https://api.razorpay.com https://formspree.io",
      "frame-src https://accounts.google.com https://api.razorpay.com",
    ].join('; '),
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_GOOGLE_CLIENT_ID: rootEnvValue('NEXT_PUBLIC_GOOGLE_CLIENT_ID') || rootEnvValue('GOOGLE_CLIENT_ID'),
    NEXT_PUBLIC_WEB_URL: rootEnvValue('NEXT_PUBLIC_WEB_URL') || 'http://localhost:3000',
  },
  output: 'standalone',
  transpilePackages: [
    '@applypilot/shared-types',
    '@applypilot/validation',
    '@applypilot/config',
  ],
  async headers() {
    return [
      {
        source: '/((?!_next/static|_next/image|favicon.ico).*)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, must-revalidate',
          },
          ...securityHeaders,
        ],
      },
      // Public pages hold no user data. "no-store" there would only slow down visitors and the back button.
      ...['/', '/features/:path*', '/privacy', '/terms'].map((source) => ({
        source,
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }],
      })),
    ];
  },
};

export default nextConfig;
