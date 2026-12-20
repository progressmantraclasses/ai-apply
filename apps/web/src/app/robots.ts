import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/seo';

const ALLOW_PUBLIC = [
  '/',
  '/pricing',
  '/login',
  '/privacy',
  '/terms',
  '/llms.txt',
  '/llms-full.txt',
  '/favicon.ico',
  '/icon.svg',
  '/logo.svg',
  '/opengraph-image',
  '/twitter-image',
];
const DISALLOW_PRIVATE = [
  '/dashboard',
  '/applications',
  '/auto-apply',
  '/automation',
  '/cover-letters',
  '/discover',
  '/email-finder',
  '/integrations',
  '/job-board',
  '/outreach',
  '/profile',
  '/recommended',
  '/recruiter',
  '/resumes',
  '/settings',
  '/startup-boards',
  '/api/',
];

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl();
  const botAgents = [
    '*',
    'Googlebot',
    'Bingbot',
    'GPTBot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'Google-Extended',
    'ClaudeBot',
    'anthropic-ai',
    'PerplexityBot',
    'Applebot-Extended',
  ];

  return {
    rules: botAgents.map((userAgent) => ({
      userAgent,
      allow: ALLOW_PUBLIC,
      disallow: DISALLOW_PRIVATE,
    })),
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
