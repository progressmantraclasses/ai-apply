import type { ATSPlatform, JobDetails } from '@applypilot/shared-types';
import { BaseATSAdapter } from './base';

/**
 * Greenhouse ATS Adapter
 *
 * Detection:
 *  - URLs matching `boards.greenhouse.io/*`, `job-boards.greenhouse.io/*`, or embedded `#grnhse_app` / `gh_jid` query param.
 * Extraction:
 *  - Extracts job title (`h1`), company from path/meta, location, and description body.
 * Automation Policy:
 *  - Supports semantic autofill and guarded submission when explicitly authorized in RESTRICTED_AUTOMATION mode.
 */
export class GreenhouseAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'GREENHOUSE';
  readonly displayName = 'Greenhouse';
  readonly supportsAutoSubmit = true;

  async detect(url: string, doc?: Document): Promise<boolean> {
    const lower = url.toLowerCase();
    if (
      lower.includes('boards.greenhouse.io') ||
      lower.includes('job-boards.greenhouse.io') ||
      lower.includes('gh_jid=')
    ) {
      return true;
    }
    if (doc) {
      return Boolean(
        doc.querySelector(
          '#grnhse_app, form#application_form[action*="greenhouse"], iframe[src*="greenhouse.io"], script[src*="greenhouse.io"], meta[content*="greenhouse" i]',
        ),
      );
    }
    return false;
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const parsedUrl = new URL(url);
    const segments = parsedUrl.pathname.split('/').filter(Boolean);
    const boardToken = segments[0] || 'unknown-company';
    const jobIdMatch = url.match(/jobs\/(\d+)/) || url.match(/gh_jid=(\d+)/);

    const title =
      doc?.querySelector('h1.app-title, h1')?.textContent?.trim() || 'Software Engineer';
    const companyName =
      doc?.querySelector('.company-name')?.textContent?.replace(/^at\s+/i, '').trim() ||
      boardToken.replace(/-/g, ' ');
    const location =
      doc?.querySelector('.location')?.textContent?.trim() || undefined;
    const description =
      doc?.querySelector('#content, .job__description, main')?.textContent?.trim() ||
      `Greenhouse role imported from ${url}`;

    return {
      externalJobId: jobIdMatch?.[1],
      companyName,
      title,
      description,
      location,
      applicationUrl: url,
      sourcePlatform: 'GREENHOUSE',
      metadata: { boardToken },
    };
  }
}
