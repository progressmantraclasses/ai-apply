import type { MetadataRoute } from 'next';
import { FEATURE_LINKS, featurePath } from '@/lib/feature-links';
import { getSiteUrl } from '@/lib/seo';

/** Update when the public copy changes. A date that moves on every build teaches crawlers to ignore it. */
const CONTENT_UPDATED = '2026-12-24';
const LEGAL_UPDATED = '2026-12-20';

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl();
  const content = ['/', '/features', ...FEATURE_LINKS.map((f) => featurePath(f.slug)), '/pricing'];
  return [
    ...content.map((path) => ({ url: `${siteUrl}${path}`, lastModified: CONTENT_UPDATED })),
    ...['/privacy', '/terms'].map((path) => ({ url: `${siteUrl}${path}`, lastModified: LEGAL_UPDATED })),
  ];
}
