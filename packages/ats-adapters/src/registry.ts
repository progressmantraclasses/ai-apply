import type { ATSAdapter, ATSPlatform } from '@applypilot/shared-types';
import { AshbyAdapter } from './ashby';
import { extendedAdapters } from './extended-adapters';
import { GenericATSAdapter } from './generic';
import { GoogleFormsAdapter } from './google-forms';
import { GreenhouseAdapter } from './greenhouse';
import { LeverAdapter } from './lever';
import { LinkedInAdapter } from './linkedin';
import { WorkdayAdapter } from './workday';

const adapters: ATSAdapter[] = [
  new GreenhouseAdapter(),
  new LeverAdapter(),
  new AshbyAdapter(),
  new WorkdayAdapter(),
  new LinkedInAdapter(),
  new GoogleFormsAdapter(),
  ...extendedAdapters,
  new GenericATSAdapter(),
];

export async function detectATSAdapter(url: string, doc?: Document): Promise<ATSAdapter | null> {
  for (const adapter of adapters) {
    if (await adapter.detect(url, doc)) {
      return adapter;
    }
  }
  return null;
}

export function detectATSAdapterSync(url: string, doc?: Document): ATSAdapter | null {
  const lower = url.toLowerCase();
  if (lower.includes('greenhouse.io')) return getAdapterByPlatform('GREENHOUSE');
  if (lower.includes('lever.co')) return getAdapterByPlatform('LEVER');
  if (lower.includes('ashbyhq.com')) return getAdapterByPlatform('ASHBY');
  if (lower.includes('myworkdayjobs.com')) return getAdapterByPlatform('WORKDAY');
  if (lower.includes('linkedin.com/jobs')) return getAdapterByPlatform('LINKEDIN');
  if (lower.includes('docs.google.com/forms')) return getAdapterByPlatform('GOOGLE_FORMS');

  for (const adapter of extendedAdapters) {
    // ConfiguredATSAdapter URL + DOM checks are synchronous internally
    const spec = adapter as unknown as {
      spec?: { urlPatterns?: string[]; domSelector?: string };
    };
    if (spec.spec?.urlPatterns?.some((p) => lower.includes(p))) return adapter;
    if (doc && spec.spec?.domSelector && doc.querySelector(spec.spec.domSelector)) return adapter;
  }
  return getAdapterByPlatform('GENERIC');
}

export function getAdapterByPlatform(platform: ATSPlatform): ATSAdapter | null {
  return adapters.find((a) => a.platform === platform) ?? null;
}

export function listAdapterPlatforms(): ATSPlatform[] {
  return adapters.map((a) => a.platform);
}
