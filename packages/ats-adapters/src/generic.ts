import type { ATSPlatform, FormSchema, JobDetails } from '@applypilot/shared-types';
import { BaseATSAdapter } from './base';

/**
 * Generic Website & Custom Career Page Adapter
 *
 * Detects any normal website containing an interactive form (excluding header/search inputs)
 * or career/job posting pages (`JobPosting` JSON-LD / career URL keywords).
 * Uses semantic DOM labels and enforces manual user submission.
 */
export class GenericATSAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'GENERIC';
  readonly displayName = 'Website Form';
  readonly supportsAutoSubmit = false;

  async detect(url: string, doc?: Document): Promise<boolean> {
    const lower = url.toLowerCase();
    const hasCareerUrlHint = /\/(job|jobs|career|careers|apply|position|opening|role|form|contact|register)\b/i.test(lower);

    if (!doc) {
      return hasCareerUrlHint;
    }

    const hasJobSchema = Array.from(
      doc.querySelectorAll('script[type="application/ld+json"]'),
    ).some((s) => (s.textContent || '').includes('JobPosting'));

    const realInputs = Array.from(
      doc.querySelectorAll('input:not([type="hidden"]):not([type="search"]):not([type="submit"]):not([type="button"]), textarea, select'),
    ).filter((el) => !el.closest('[role="search"], nav, header'));

    return hasJobSchema || realInputs.length >= 2 || (hasCareerUrlHint && (realInputs.length >= 1 || Boolean(doc.querySelector('h1'))));
  }

  override async detectForm(doc?: Document, inspectOptions = false): Promise<FormSchema> {
    const schema = await super.detectForm(doc, inspectOptions);
    const filteredFields = schema.fields.filter((f) => {
      const l = `${f.label} ${f.name}`.toLowerCase();
      return f.type !== 'text' || !l.includes('search');
    });
    const filteredCustom = filteredFields.filter((f) => !f.semanticKey && f.type !== 'file');
    return {
      ...schema,
      fields: filteredFields,
      customQuestions: filteredCustom,
    };
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const parsedUrl = new URL(url);
    const title =
      doc?.querySelector('h1')?.textContent?.trim() ||
      doc?.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
      doc?.title?.trim() ||
      'Web Form / Role';

    const companyName =
      doc?.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() ||
      parsedUrl.hostname.replace(/^(www|jobs|apply|careers)\./, '').split('.')[0] ||
      'Website';

    const description =
      doc?.querySelector('main, article, [class*="description" i]')?.textContent?.trim() ||
      doc?.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ||
      `Imported from ${url}`;

    return {
      companyName,
      title: title.slice(0, 200),
      description: description.slice(0, 8000),
      applicationUrl: url,
      sourcePlatform: 'MANUAL',
      metadata: {
        atsPlatform: 'GENERIC',
        atsDisplayName: 'Website Form',
      },
    };
  }
}
