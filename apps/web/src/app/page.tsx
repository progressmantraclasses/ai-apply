import { HomeClient } from '@/components/home-client';
import { JsonLd } from '@/components/json-ld';
import {
  buildFaqJsonLd,
  buildOrganizationJsonLd,
  buildSoftwareApplicationJsonLd,
  buildWebSiteJsonLd,
  getSiteUrl,
  pageMetadata,
} from '@/lib/seo';

export const metadata = pageMetadata({
  title: 'JobSpirit: Free Auto Apply for Jobs in Chrome',
  absoluteTitle: true,
  description:
    'Auto apply to jobs for free in Chrome. JobSpirit finds openings, tailors your resume, fills applications and writes to recruiters. You review and submit.',
  path: '/',
});

export default function HomePage() {
  const siteUrl = getSiteUrl();
  return (
    <>
      <JsonLd data={buildOrganizationJsonLd(siteUrl)} />
      <JsonLd data={buildWebSiteJsonLd(siteUrl)} />
      <JsonLd data={buildSoftwareApplicationJsonLd(siteUrl)} />
      <JsonLd data={buildFaqJsonLd()} />
      <HomeClient />
    </>
  );
}
