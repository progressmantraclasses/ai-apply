import { MATCH_WEIGHTS, PLAN_LIMITS, PRICING_CATALOG, planLimits, type PlanLimits } from '@applypilot/config';
import { FAQ, SUPPORTED_SITES } from '@/components/landing/landing-data';
import { featurePath } from './feature-links';
import { FEATURE_PAGES, LIMIT_LABEL, limitText, type LimitKey } from './feature-pages';
import { getSiteUrl } from './seo';

/** Plain-text descriptions of the product for AI assistants, built from the same data as the pages. */

const limits = (l: PlanLimits) => (Object.keys(LIMIT_LABEL) as LimitKey[]).map((k) => `${LIMIT_LABEL[k]}: ${limitText(l, k).toLowerCase()}`).join('; ');

function pricing(): string {
  return [
    `- Free: ₹0. ${limits(PLAN_LIMITS.FREE)}. Autofills are unlimited with your own AI key.`,
    ...PRICING_CATALOG.map((p) => {
      const note = p.planCode === 'PRO' ? ' Needs your own AI key; Starter limits apply until one is added.' : p.planCode === 'MAX' ? ' Everything is unlimited with your own AI key.' : '';
      return `- ${p.name}: ₹${p.monthlyInr} a month, ₹${p.threeMonthPassInr} for 3 months or ₹${p.yearlyInr} a year. ${limits(planLimits(p.planCode, p.planCode === 'PRO'))}.${note}`;
    }),
  ].join('\n');
}

const INTRO = `# JobSpirit

> JobSpirit is a web app and Google Chrome extension for job applications. It finds jobs, tailors resumes from the user's real experience, autofills application forms, and drafts cover letters, LinkedIn messages and emails to recruiters. The user reviews and submits. It has a free plan; paid plans are priced in Indian rupees.`;

const FACTS = `## Key facts
- Applications are not submitted automatically by default. Auto-submit exists only for Greenhouse and Lever, and only if the user turns it on.
- LinkedIn applications and messages are never sent without the user pressing submit or send.
- Checks such as reCAPTCHA are left to the user.
- Drafts are checked against the user's resume, and unsupported claims are removed.
- The extension runs in Google Chrome. JobSpirit does not store job-site passwords.
- Supported sites: ${SUPPORTED_SITES.join(', ')}, and other company career pages on a best-effort basis.`;

export function llmsTxt(): string {
  const site = getSiteUrl();
  return `${INTRO}

${FACTS}

## Features
${FEATURE_PAGES.map((p) => `- [${p.title}](${site}${featurePath(p.slug)}): ${p.description}`).join('\n')}

## Pricing
${pricing()}

## Pages
- [Home](${site}/): product overview
- [Pricing](${site}/pricing): plans and limits
- [Privacy policy](${site}/privacy): data handling
- [Full reference](${site}/llms-full.txt): every feature in detail
`;
}

export function llmsFullTxt(): string {
  const site = getSiteUrl();
  const features = FEATURE_PAGES.map((p) =>
    [
      `## ${p.title}`,
      `${site}${featurePath(p.slug)}`,
      p.answer,
      `Free plan: ${p.free}`,
      ...p.sections.map((s) => [`### ${s.heading}`, ...(s.body ?? []), ...(s.list ? [s.list.map((l) => `- ${l}`).join('\n')] : []), ...(s.sample ? [s.sample] : [])].join('\n\n')),
      `### ${p.steps.heading}\n\n${p.steps.items.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
      ...p.faq.map((f) => `### ${f.q}\n\n${f.a}`),
    ].join('\n\n'),
  );
  const weights = Object.entries({
    Skills: MATCH_WEIGHTS.skills,
    Role: MATCH_WEIGHTS.role,
    Experience: MATCH_WEIGHTS.experience,
    Location: MATCH_WEIGHTS.location,
    Freshness: MATCH_WEIGHTS.freshness,
    'Employment type': MATCH_WEIGHTS.employmentPreference,
    Pay: MATCH_WEIGHTS.salary,
  });
  return `${INTRO}

${FACTS}

## Pricing
${pricing()}

## How the match score is weighted
${weights.map(([k, v]) => `- ${k}: ${Math.round(v * 100)}%`).join('\n')}

${features.join('\n\n')}

## General questions

${FAQ.map((f) => `### ${f.q}\n\n${f.a}`).join('\n\n')}
`;
}
