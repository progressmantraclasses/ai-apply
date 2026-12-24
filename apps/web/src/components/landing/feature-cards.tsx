import React from 'react';
import Link from 'next/link';
import { featurePath, type FeatureSlug } from '@/lib/feature-links';
import { FEATURE_PAGES } from '@/lib/feature-pages';

/** Links to feature pages, in the order of the slugs given (all pages by default). */
export function FeatureCards({ slugs = FEATURE_PAGES.map((p) => p.slug) }: { slugs?: FeatureSlug[] }) {
  return (
    <ul className="fp-cards">
      {slugs.map((slug) => {
        const p = FEATURE_PAGES.find((x) => x.slug === slug)!;
        return (
          <li key={slug}>
            <Link href={featurePath(slug)}>
              <strong>{p.title}</strong>
              <p>{p.description}</p>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
