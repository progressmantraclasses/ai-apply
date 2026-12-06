import type {
  ATSPlatform,
  FormStatusResult,
  JobDetails,
  TriggerActionResult,
} from '@applypilot/shared-types';
import { BaseATSAdapter, querySelectorAllDeep, simulateRealClick } from './base';

interface ATSPlatformSpec {
  platform: ATSPlatform;
  displayName: string;
  urlPatterns: string[];
  domSelector?: string;
  applySelector?: string;
}

const EXTENDED_ATS_SPECS: ATSPlatformSpec[] = [
  // Top India-first HRMS & ATS platforms
  {
    platform: 'DARWINBOX',
    displayName: 'Darwinbox',
    urlPatterns: ['darwinbox.in', 'darwinbox.com'],
    domSelector: '[class*="darwinbox" i], meta[content*="Darwinbox" i], [id*="darwinbox" i]',
  },
  {
    platform: 'ZOHO_RECRUIT',
    displayName: 'Zoho Recruit',
    urlPatterns: ['zohorecruit.com', 'zohorecruit.in', 'recruit.zoho.com', 'recruit.zoho.in'],
    domSelector: '#zr-job-details, [class*="zohorecruit" i], form[action*="zohorecruit" i]',
  },
  {
    platform: 'KEKA',
    displayName: 'Keka Hire',
    urlPatterns: ['keka.com/careers', 'kekahire.com', '.keka.com'],
    domSelector: '[class*="keka-hire" i], [data-keka-hire]',
  },
  {
    platform: 'GREYTHR',
    displayName: 'greytHR',
    urlPatterns: ['greythr.com'],
    domSelector: '[class*="greythr" i]',
  },
  {
    platform: 'FRESHTEAM',
    displayName: 'Freshteam',
    urlPatterns: ['freshteam.com'],
    domSelector: '.freshteam-careers, [data-freshteam], form[action*="freshteam" i]',
  },
  {
    platform: 'TURBOHIRE',
    displayName: 'TurboHire',
    urlPatterns: ['turbohire.co'],
    domSelector: '[class*="turbohire" i]',
  },
  {
    platform: 'PYJAMAHR',
    displayName: 'PyjamaHR',
    urlPatterns: ['pyjamahr.com'],
    domSelector: '[class*="pyjamahr" i]',
  },
  {
    platform: 'SKILLATE',
    displayName: 'Skillate',
    urlPatterns: ['skillate.com'],
    domSelector: '[class*="skillate" i]',
  },
  {
    platform: 'ZIMYO',
    displayName: 'Zimyo',
    urlPatterns: ['zimyo.com', 'zimyo.work'],
  },
  {
    platform: 'FOUNDIT',
    displayName: 'foundit (Monster India)',
    urlPatterns: ['foundit.in', 'monsterindia.com'],
    domSelector: '.applyBtn, #apply-btn, .jdContainer',
  },
  {
    platform: 'UNSTOP',
    displayName: 'Unstop',
    urlPatterns: ['unstop.com/jobs', 'unstop.com/internships', 'unstop.com/o/', 'unstop.com/competitions'],
    domSelector: '.register-btn, app-register-btn',
  },
  {
    platform: 'CUTSHORT',
    displayName: 'Cutshort',
    urlPatterns: ['cutshort.io/job', 'cutshort.io/company'],
  },
  {
    platform: 'HIRIST',
    displayName: 'Hirist / iimjobs',
    urlPatterns: ['hirist.tech', 'hirist.com', 'iimjobs.com'],
    domSelector: '.apply-btn, #applyBtn',
  },
  {
    platform: 'INSTAHYRE',
    displayName: 'Instahyre',
    urlPatterns: ['instahyre.com/job', 'instahyre.com/candidate'],
    domSelector: '#apply-button, .apply-button',
  },
  {
    platform: 'SUPERSET',
    displayName: 'Superset',
    urlPatterns: ['joinsuperset.com'],
  },
  {
    platform: 'ORACLE_RECRUITING',
    displayName: 'Oracle Recruiting Cloud',
    urlPatterns: ['oraclecloud.com/hcmi', 'oraclecloud.com/hcmui/candidateexperience'],
    domSelector: '[data-qa="applyButton"], .apply-flow-container, [class*="candidate-experience" i]',
  },
  {
    platform: 'SUCCESSFACTORS',
    displayName: 'SAP SuccessFactors',
    urlPatterns: ['successfactors.com', 'successfactors.eu', 'sapsf.com', 'sapsf.eu', 'jobs.sap.com'],
    domSelector: '#applyOption-top, .sfCareerSite, [data-careersite]',
    applySelector: '#applyOption-top, a[href*="apply"], button[id*="apply"]',
  },
  {
    platform: 'EIGHTFOLD',
    displayName: 'Eightfold AI',
    urlPatterns: ['eightfold.ai'],
    domSelector: '[data-test-id="apply-button"], .pcs-apply-button',
  },
  {
    platform: 'APNA',
    displayName: 'Apna / WorkIndia',
    urlPatterns: ['apna.co', 'workindia.in'],
  },
  {
    platform: 'SHINE',
    displayName: 'Shine',
    urlPatterns: ['shine.com/jobs'],
  },
  {
    platform: 'NAUKRI',
    displayName: 'Naukri',
    urlPatterns: ['naukri.com/job-listings', 'naukri.com/jobs', 'naukri.com/mnjuser', 'naukrigulf.com'],
    domSelector: '.jd-header-title, #apply-button',
    applySelector: '#apply-button, #company-site-button, .apply-button',
  },
  {
    platform: 'INTERNSHALA',
    displayName: 'Internshala',
    urlPatterns: ['internshala.com/internship', 'internshala.com/job'],
    domSelector: '.heading_4_5.profile, #easy_apply_button',
    applySelector: '#easy_apply_button, #continue_button',
  },
  {
    platform: 'INDEED',
    displayName: 'Indeed',
    urlPatterns: ['indeed.com/viewjob', 'indeed.com/jobs', 'indeed.com/rc/', 'indeed.co.in', 'in.indeed.com', 'smartapply.indeed.com'],
    domSelector: '.jobsearch-JobInfoHeader-title, #ia-container',
    applySelector: '#indeedApplyButton, button[id*="indeedApply"], .ia-continueButton',
  },
  {
    platform: 'WELLFOUND',
    displayName: 'Wellfound',
    urlPatterns: ['wellfound.com/jobs', 'wellfound.com/role', 'angel.co/jobs'],
  },
  // Global enterprise & startup ATS widely used by India R&D / MNC centers
  {
    platform: 'SMARTRECRUITERS',
    displayName: 'SmartRecruiters',
    urlPatterns: ['smartrecruiters.com'],
    domSelector: '[data-test="job-title"], meta[content*="SmartRecruiters" i]',
  },
  {
    platform: 'WORKABLE',
    displayName: 'Workable',
    urlPatterns: ['workable.com'],
    domSelector: '[data-ui="job-title"], form[action*="workable"]',
  },
  {
    platform: 'BAMBOOHR',
    displayName: 'BambooHR',
    urlPatterns: ['bamboohr.com/careers', 'bamboohr.com/jobs'],
    domSelector: '.BambooHR-ATS-board, [data-bamboohr]',
  },
  {
    platform: 'ICIMS',
    displayName: 'iCIMS',
    urlPatterns: ['icims.com'],
    domSelector: '.iCIMS_MainWrapper, iframe[src*="icims.com"]',
  },
  {
    platform: 'RIPPLING',
    displayName: 'Rippling ATS',
    urlPatterns: ['ats.rippling.com', 'rippling.com/jobs'],
  },
  {
    platform: 'TALEO',
    displayName: 'Oracle Taleo',
    urlPatterns: ['taleo.net'],
  },
  {
    platform: 'JOBVITE',
    displayName: 'Jobvite',
    urlPatterns: ['jobvite.com'],
    domSelector: '.jv-page-body, form[action*="jobvite"]',
  },
  {
    platform: 'RECRUITEE',
    displayName: 'Recruitee',
    urlPatterns: ['recruitee.com'],
    domSelector: '[data-testid="offer-title"]',
  },
  {
    platform: 'BREEZY',
    displayName: 'Breezy HR',
    urlPatterns: ['breezy.hr'],
    domSelector: '.breezy-apply, form[action*="breezy"]',
  },
  {
    platform: 'JAZZHR',
    displayName: 'JazzHR',
    urlPatterns: ['applytojob.com'],
  },
  {
    platform: 'PINPOINT',
    displayName: 'Pinpoint',
    urlPatterns: ['pinpointhq.com'],
  },
  {
    platform: 'TEAMTAILOR',
    displayName: 'Teamtailor',
    urlPatterns: ['teamtailor.com'],
  },
  {
    platform: 'GEM',
    displayName: 'Gem',
    urlPatterns: ['jobs.gem.com'],
  },
];

function isExtendedVisible(el: Element): boolean {
  if (typeof HTMLElement !== 'undefined' && !(el instanceof HTMLElement)) return false;
  const h = el as HTMLElement;
  const style = h.ownerDocument?.defaultView?.getComputedStyle?.(h);
  if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
    return false;
  }
  const rect = h.getBoundingClientRect?.();
  if (rect && rect.width === 0 && rect.height === 0 && h.offsetParent === null) {
    return false;
  }
  return true;
}

function extractJsonLdJob(doc?: Document): {
  title?: string;
  companyName?: string;
  description?: string;
  location?: string;
} {
  if (!doc) return {};
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  for (const script of scripts) {
    try {
      const parsed = JSON.parse(script.textContent || '{}');
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item?.['@type'] === 'JobPosting') {
          return {
            title: typeof item.title === 'string' ? item.title : undefined,
            companyName:
              typeof item.hiringOrganization?.name === 'string'
                ? item.hiringOrganization.name
                : undefined,
            description:
              typeof item.description === 'string'
                ? item.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
                : undefined,
            location:
              typeof item.jobLocation?.address?.addressLocality === 'string'
                ? item.jobLocation.address.addressLocality
                : undefined,
          };
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return {};
}

/**
 * Data-driven ATS Adapter for SmartRecruiters, Workable, BambooHR, iCIMS, Rippling,
 * Taleo, Jobvite, Recruitee, Indeed, Wellfound, Naukri, and Internshala.
 *
 * Uses JSON-LD `JobPosting` metadata, semantic headings, and accessible form labels.
 * Enforces user-directed manual submission (`supportsAutoSubmit = false`).
 */
export class ConfiguredATSAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform;
  readonly displayName: string;
  readonly supportsAutoSubmit = false;

  constructor(private readonly spec: ATSPlatformSpec) {
    super();
    this.platform = spec.platform;
    this.displayName = spec.displayName;
  }

  async detect(url: string, doc?: Document): Promise<boolean> {
    const lower = url.toLowerCase();
    if (this.spec.urlPatterns.some((pattern) => lower.includes(pattern))) {
      return true;
    }
    if (doc && this.spec.domSelector) {
      return Boolean(doc.querySelector(this.spec.domSelector));
    }
    return false;
  }

  override getFormStatus(doc?: Document): FormStatusResult {
    if (!doc) return { ready: false, stepSignature: 'no-doc' };
    const scope =
      doc.querySelector('[role="dialog"], [aria-modal="true"], main form, form, main') ?? doc.body;
    const controls = querySelectorAllDeep(
      scope,
      'input, textarea, select, [role="combobox"], button[aria-haspopup="listbox"]',
    ).filter((el) => {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'search'].includes(t)) return false;
      if (el.closest('[role="search"], header, nav')) return false;
      const hint = `${el.getAttribute('id') || ''} ${el.getAttribute('name') || ''} ${el.getAttribute('placeholder') || ''}`;
      return !/\b(search|keyword)\b/i.test(hint);
    });

    const buttons = Array.from(scope?.querySelectorAll('button, input[type="submit"]') ?? []);
    const nextBtn = buttons.find((b) => {
      if (!isExtendedVisible(b)) return false;
      const txt = (b.textContent || (b as HTMLInputElement).value || '').replace(/\s+/g, ' ').trim();
      return /^(save\s*(?:&|and)\s*continue|next|continue|proceed|review)$/i.test(txt);
    });
    const submitBtn = buttons.find((b) => {
      if (!isExtendedVisible(b)) return false;
      const txt = (b.textContent || (b as HTMLInputElement).value || '').replace(/\s+/g, ' ').trim();
      return /^submit(\s+application|\s+form)?$/i.test(txt);
    });
    const heading = scope?.querySelector('h1, h2, h3')?.textContent?.trim() || '';
    const sig = controls
      .map((c) => c.getAttribute('id') || c.getAttribute('name') || c.tagName)
      .join('|');

    return {
      ready: controls.length > 0,
      stepSignature: `${heading}::${sig}`,
      atFinalReview: Boolean(submitBtn && !nextBtn),
    };
  }

  override triggerApply(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };
    if (this.getFormStatus(doc).ready) return { triggered: true };

    if (this.spec.applySelector) {
      const specBtn = doc.querySelector(this.spec.applySelector);
      if (specBtn && isExtendedVisible(specBtn)) {
        specBtn.scrollIntoView({ block: 'center' });
        simulateRealClick(specBtn);
        return { triggered: true };
      }
    }

    const root = doc.querySelector('main, article') ?? doc;
    const applyBtn = Array.from(root.querySelectorAll('button, a')).find((el) => {
      if (!isExtendedVisible(el) || el.closest('header, nav, [role="search"]')) return false;
      const txt = el.textContent?.replace(/\s+/g, ' ').trim() || '';
      const aria = el.getAttribute('aria-label') || '';
      return (
        /^(easy apply|apply now|apply for this job|apply to job|quick apply|i'm interested|register & apply|apply)$/i.test(
          txt,
        ) || /^(easy apply|apply now|apply for)/i.test(aria)
      );
    });
    if (!applyBtn) return { triggered: false };

    applyBtn.scrollIntoView({ block: 'center' });
    simulateRealClick(applyBtn);
    return { triggered: true };
  }

  override triggerNextStep(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };
    const status = this.getFormStatus(doc);
    if (!status.ready) return { triggered: false };
    if (status.atFinalReview) return { triggered: false, atFinalReview: true };

    const scope =
      doc.querySelector('[role="dialog"], [aria-modal="true"], main form, form, main') ?? doc.body;
    const nextBtn = Array.from(scope?.querySelectorAll('button') ?? []).find((b) => {
      if (!isExtendedVisible(b) || b.closest('header, nav')) return false;
      const txt = b.textContent?.replace(/\s+/g, ' ').trim() || '';
      if (/\bsubmit\b/i.test(txt)) return false;
      return /^(save\s*(?:&|and)\s*continue|next|continue|proceed|review)$/i.test(txt);
    });
    if (!nextBtn) return { triggered: false };

    nextBtn.scrollIntoView({ block: 'center' });
    simulateRealClick(nextBtn);
    return { triggered: true };
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const parsedUrl = new URL(url);
    const jsonLd = extractJsonLdJob(doc);
    const ogSite = doc?.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim();
    const h1 = doc?.querySelector('h1')?.textContent?.trim();
    const docTitle = doc?.title?.trim();

    const title = jsonLd.title || h1 || docTitle || `${this.displayName} Job`;
    const companyName =
      jsonLd.companyName ||
      ogSite ||
      parsedUrl.hostname.replace(/^(www|jobs|apply|careers)\./, '').split('.')[0] ||
      this.displayName;
    const description =
      jsonLd.description ||
      doc?.querySelector('main, article, [class*="description" i], #job-description')?.textContent?.trim() ||
      `${this.displayName} role imported from ${url}`;

    return {
      externalJobId: parsedUrl.pathname.split('/').filter(Boolean).pop(),
      companyName,
      title,
      description: description.slice(0, 8000),
      location: jsonLd.location,
      applicationUrl: url,
      sourcePlatform: 'MANUAL',
      metadata: {
        atsPlatform: this.platform,
        atsDisplayName: this.displayName,
      },
    };
  }
}

export const extendedAdapters: ConfiguredATSAdapter[] = EXTENDED_ATS_SPECS.map(
  (spec) => new ConfiguredATSAdapter(spec),
);
