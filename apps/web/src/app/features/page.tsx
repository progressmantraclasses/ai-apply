import { JsonLd } from '@/components/json-ld';
import { FeatureCards } from '@/components/landing/feature-cards';
import { SiteFooter } from '@/components/landing/site-footer';
import { SiteHeader } from '@/components/landing/site-header';
import { featurePath } from '@/lib/feature-links';
import { FEATURE_PAGES } from '@/lib/feature-pages';
import { buildBreadcrumbJsonLd, getSiteUrl, pageMetadata } from '@/lib/seo';
import '@/components/landing/landing.css';
import '@/components/landing/landing-motion.css';
import './features.css';

export const metadata = pageMetadata({
  title: 'Features: Auto Apply, Resume and Outreach',
  description: 'Everything JobSpirit does for a job search: free auto apply, LinkedIn and Naukri autofill, startup job boards, resume tailoring, cold emails and more.',
  path: '/features',
});

export default function FeaturesPage() {
  const siteUrl = getSiteUrl();
  return (
    <div className="lp">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          name: 'JobSpirit features',
          itemListElement: FEATURE_PAGES.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: p.title, url: `${siteUrl}${featurePath(p.slug)}` })),
        }}
      />
      <JsonLd
        data={buildBreadcrumbJsonLd(siteUrl, [
          ['Home', '/'],
          ['Features', '/features'],
        ])}
      />
      <SiteHeader />
      <main>
        <section className="lp-section">
          <div className="lp-wrap">
            <h1 className="lp-h1 lp-display">Tools for every step of a job search</h1>
            <p className="lp-lead">Find openings, tailor your resume, fill the applications and write to the people hiring. Each page says what is free and what is paid.</p>
            <FeatureCards />
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
