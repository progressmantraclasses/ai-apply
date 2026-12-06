import type { ATSPlatform, JobDetails } from '@applypilot/shared-types';
import { BaseATSAdapter } from './base';

/**
 * Ashby ATS Adapter
 *
 * Detection:
 *  - URLs matching `jobs.ashbyhq.com/<board>/<jobId>` or Ashby DOM root attributes.
 * Extraction:
 *  - Extracts title, company slug, location, and job description via semantic headings.
 * Automation Policy:
 *  - Supports semantic autofill; requires user review & manual submission click.
 */
export class AshbyAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'ASHBY';
  readonly displayName = 'Ashby';
  readonly supportsAutoSubmit = false;

  async detect(url: string, doc?: Document): Promise<boolean> {
    if (url.toLowerCase().includes('jobs.ashbyhq.com')) return true;
    if (doc) {
      return Boolean(doc.querySelector('[data-ashby-job-posting], meta[content*="ashbyhq" i]'));
    }
    return false;
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const parsedUrl = new URL(url);
    const segments = parsedUrl.pathname.split('/').filter(Boolean);
    const boardSlug = segments[0] || 'ashby-company';
    const externalJobId = segments[1];

    const title = doc?.querySelector('h1')?.textContent?.trim() || 'Open Position';
    const description =
      doc?.querySelector('main, article')?.textContent?.trim() ||
      `Ashby job imported from ${url}`;

    return {
      externalJobId,
      companyName: boardSlug.replace(/-/g, ' '),
      title,
      description,
      applicationUrl: url,
      sourcePlatform: 'ASHBY',
      metadata: { boardSlug },
    };
  }
}
