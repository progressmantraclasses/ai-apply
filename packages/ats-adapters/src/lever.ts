import type { ATSPlatform, JobDetails } from '@applypilot/shared-types';
import { BaseATSAdapter } from './base';

/**
 * Lever ATS Adapter
 *
 * Detection:
 *  - URLs matching `jobs.lever.co/<company>/<postingId>` or Lever form signatures.
 * Extraction:
 *  - Extracts title from `.posting-headline h2`, company from URL slug, location & commitment from `.posting-categories`.
 * Automation Policy:
 *  - Supports semantic autofill and guarded submission when explicitly authorized.
 */
export class LeverAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'LEVER';
  readonly displayName = 'Lever';
  readonly supportsAutoSubmit = true;

  async detect(url: string, doc?: Document): Promise<boolean> {
    if (url.toLowerCase().includes('jobs.lever.co')) return true;
    if (doc) {
      return Boolean(doc.querySelector('.posting-headline, form[action*="jobs.lever.co"]'));
    }
    return false;
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const parsedUrl = new URL(url);
    const segments = parsedUrl.pathname.split('/').filter(Boolean);
    const companySlug = segments[0] || 'lever-company';
    const externalJobId = segments[1]?.replace(/\/apply$/, '');

    const title =
      doc?.querySelector('.posting-headline h2, h1')?.textContent?.trim() || 'Role at ' + companySlug;
    const location =
      doc?.querySelector('.posting-categories .location')?.textContent?.trim() || undefined;
    const employmentType =
      doc?.querySelector('.posting-categories .commitment')?.textContent?.trim() || undefined;
    const description =
      doc?.querySelector('.section-wrapper, main')?.textContent?.trim() ||
      `Lever posting imported from ${url}`;

    return {
      externalJobId,
      companyName: companySlug.replace(/-/g, ' '),
      title,
      description,
      location,
      employmentType,
      applicationUrl: url,
      sourcePlatform: 'LEVER',
      metadata: { companySlug },
    };
  }
}
