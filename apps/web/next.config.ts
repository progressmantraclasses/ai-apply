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

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_GOOGLE_CLIENT_ID: rootEnvValue('NEXT_PUBLIC_GOOGLE_CLIENT_ID') || rootEnvValue('GOOGLE_CLIENT_ID'),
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
        ],
      },
    ];
  },
};

export default nextConfig;
