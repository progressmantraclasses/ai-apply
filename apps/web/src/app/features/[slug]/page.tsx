import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PLAN_LIMITS, PRICING_CATALOG, planLimits } from '@applypilot/config';
import { JsonLd } from '@/components/json-ld';
import { FeatureCards } from '@/components/landing/feature-cards';
import { SiteFooter } from '@/components/landing/site-footer';
import { SiteHeader } from '@/components/landing/site-header';
import { featurePath } from '@/lib/feature-links';
import { FEATURE_PAGES, LIMIT_LABEL, featurePage, limitText, type LimitKey } from '@/lib/feature-pages';
import { buildBreadcrumbJsonLd, buildFaqJsonLd, buildFeaturePageJsonLd, getSiteUrl, pageMetadata } from '@/lib/seo';
import '@/components/landing/landing.css';
import '@/components/landing/landing-motion.css';
import '../features.css';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => FEATURE_PAGES.map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = featurePage((await params).slug);
  return page ? pageMetadata({ title: page.title, description: page.description, path: featurePath(page.slug) }) : {};
}

function PlanTable({ limit }: { limit: LimitKey }) {
  return (
    <div className="fp-table">
      <table>
        <thead>
          <tr>
            <th scope="col">Plan</th>
            <th scope="col">Price</th>
            <th scope="col">{LIMIT_LABEL[limit]}</th>
            <th scope="col">With your own AI key</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Free</th>
            <td>₹0</td>
            <td>{limitText(PLAN_LIMITS.FREE, limit)}</td>
            <td>{limitText(planLimits('FREE', true), limit)}</td>
          </tr>
          {PRICING_CATALOG.map((p) => (
            <tr key={p.planCode}>
              <th scope="row">{p.name}</th>
              <td>₹{p.monthlyInr} a month</td>
              <td>{limitText(planLimits(p.planCode), limit)}</td>
              <td>{limitText(planLimits(p.planCode, true), limit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function FeatureDetailPage({ params }: Props) {
  const page = featurePage((await params).slug);
  if (!page) notFound();
  const siteUrl = getSiteUrl();
  const path = featurePath(page.slug);

  return (
    <div className="lp">
      <JsonLd data={buildFeaturePageJsonLd(siteUrl, page)} />
      <JsonLd
        data={buildBreadcrumbJsonLd(siteUrl, [
          ['Home', '/'],
          ['Features', '/features'],
          [page.title, path],
        ])}
      />
      <JsonLd data={buildFaqJsonLd(page.faq)} />
      <SiteHeader />
      <main>
        <section className="lp-section">
          <div className="lp-wrap fp-head">
            <nav className="fp-crumbs" aria-label="Breadcrumb">
              <Link href="/">Home</Link>
              <span aria-hidden>/</span>
              <Link href="/features">Features</Link>
              <span aria-hidden>/</span>
              <span aria-current="page">{page.title}</span>
            </nav>
            <h1 className="lp-h1 lp-display">{page.h1}</h1>
            <p className="lp-lead">{page.answer}</p>
            <div className="lp-cta-row">
              <Link href="/login?mode=signup" className="lp-btn lp-btn-primary lp-btn-lg">
                Start free
              </Link>
              <Link href="/pricing" className="lp-btn lp-btn-ghost lp-btn-lg">
                See pricing
              </Link>
            </div>
            <p className="fp-free">{page.free}</p>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap">
            <div className="fp-prose">
              {page.sections.map((s) => (
                <section key={s.heading}>
                  <h2 className="lp-display">{s.heading}</h2>
                  {s.body?.map((b) => <p key={b}>{b}</p>)}
                  {s.list && (
                    <ul>
                      {s.list.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  )}
                  {s.sample && <blockquote className="fp-sample">{s.sample}</blockquote>}
                </section>
              ))}
              <section>
                <h2 className="lp-display">{page.steps.heading}</h2>
                <ol>
                  {page.steps.items.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </section>
              {page.limit && (
                <section>
                  <h2 className="lp-display">Free and paid limits</h2>
                  <PlanTable limit={page.limit} />
                </section>
              )}
            </div>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap">
            <h2 className="lp-h2 lp-display">Common questions</h2>
            <dl className="lp-qs">
              {page.faq.map((f) => (
                <div key={f.q}>
                  <dt>{f.q}</dt>
                  <dd>{f.a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="lp-section">
          <div className="lp-wrap">
            <h2 className="lp-h2 lp-display">Works well with</h2>
            <FeatureCards slugs={page.related} />
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
