import { safeFetch } from '../common/security';
import { BadRequestException, Injectable, Logger, Module } from '@nestjs/common';
import {
  ADMIN_SYNC_ROLE_PRESETS,
  CURATED_ATS_BOARD_TOKENS,
  inferSyncGroup,
} from '@applypilot/config';
import type { JobDetails, JobSourceType } from '@applypilot/shared-types';
import { detectATSAdapter } from '@applypilot/ats-adapters';

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'ref',
  'refid',
  'source',
  'gh_src',
  'trk',
  'trackingid',
  'icid',
  'fbclid',
  'gclid',
]);

export function normalizeCanonicalJobUrl(rawUrl?: string | null): string {
  const clean = (rawUrl || '').trim();
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    parsed.hash = '';
    const kept = new URLSearchParams();
    for (const [k, v] of parsed.searchParams.entries()) {
      if (!TRACKING_QUERY_PARAMS.has(k.toLowerCase())) {
        kept.append(k, v);
      }
    }
    kept.sort();
    parsed.search = kept.toString() ? `?${kept.toString()}` : '';
    const hostPath = `${parsed.protocol}//${parsed.hostname.toLowerCase().replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
    return hostPath;
  } catch {
    return clean.split('#')[0].replace(/\/+$/, '').toLowerCase();
  }
}

export function normalizeCompanyTitleKey(companyName?: string | null, title?: string | null): string {
  const norm = (v?: string | null) =>
    (v || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const c = norm(companyName);
  const t = norm(title);
  if (!c || !t) return '';
  return `${c}::${t}`;
}

export function detectCareerPageMeta(rawUrl: string): {
  normalizedUrl: string;
  detectedPlatform: string;
  boardToken: string | null;
  inferredCompany: string;
} {
  const cleanUrl = rawUrl.trim();
  if (cleanUrl.toLowerCase().includes('internshala.com')) {
    throw new BadRequestException('Internshala sync is excluded per admin policy.');
  }
  const u = new URL(cleanUrl);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new BadRequestException('Career page URL must start with http:// or https://');
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  const toTitle = (slug: string) =>
    slug
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();

  let detectedPlatform = 'CUSTOM_CAREER_URL';
  let boardToken: string | null = null;
  let inferredCompany = toTitle(host.replace(/^(www|careers|jobs|apply)\./, '').split('.')[0] || 'Company');

  if ((host.includes('greenhouse.io') || host.includes('boards.greenhouse')) && parts[0]) {
    const slug = parts[0] === 'embed' ? u.searchParams.get('for') || parts[1] || null : parts[0];
    detectedPlatform = 'GREENHOUSE';
    boardToken = slug;
    if (slug) inferredCompany = toTitle(slug);
  } else if (host.includes('lever.co') && parts[0]) {
    detectedPlatform = 'LEVER';
    boardToken = parts[0];
    inferredCompany = toTitle(parts[0]);
  } else if (host.includes('ashbyhq.com') && parts[0]) {
    detectedPlatform = 'ASHBY';
    boardToken = parts[0];
    inferredCompany = toTitle(parts[0]);
  } else if (host.includes('workable.com') && parts[0]) {
    detectedPlatform = 'WORKABLE';
    boardToken = parts[0];
    inferredCompany = toTitle(parts[0]);
  } else if (host.includes('smartrecruiters.com') && parts[0]) {
    detectedPlatform = 'SMARTRECRUITERS';
    boardToken = parts[0];
    inferredCompany = toTitle(parts[0]);
  } else if (host.endsWith('.pinpointhq.com')) {
    detectedPlatform = 'PINPOINT';
    boardToken = host.split('.')[0];
    inferredCompany = toTitle(boardToken);
  } else if (host.endsWith('.breezy.hr')) {
    detectedPlatform = 'BREEZY';
    boardToken = host.split('.')[0];
    inferredCompany = toTitle(boardToken);
  } else if (host.endsWith('.recruitee.com')) {
    detectedPlatform = 'RECRUITEE';
    boardToken = host.split('.')[0];
    inferredCompany = toTitle(boardToken);
  } else if (host.includes('myworkdayjobs.com')) {
    detectedPlatform = 'WORKDAY';
    boardToken = host.split('.')[0];
    inferredCompany = toTitle(boardToken);
  } else if (host.includes('linkedin.com')) {
    detectedPlatform = 'LINKEDIN';
  }

  return {
    normalizedUrl: cleanUrl.replace(/\/+$/, ''),
    detectedPlatform,
    boardToken,
    inferredCompany: inferredCompany || 'Company',
  };
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapPlatformToJobSourceType(platform: string): JobSourceType {
  const upper = platform.toUpperCase();
  if (
    upper === 'GREENHOUSE' ||
    upper === 'LEVER' ||
    upper === 'ASHBY' ||
    upper === 'WORKDAY' ||
    upper === 'LINKEDIN'
  ) {
    return upper as JobSourceType;
  }
  return 'MANUAL';
}

function extractJsonLdJobPostings(
  html: string,
  baseUrl: string,
  platform: string,
  companyOverride?: string,
): JobDetails[] {
  const results: JobDetails[] = [];
  const scriptMatches = html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  const hostCompany = new URL(baseUrl).hostname.replace(/^www\./, '').split('.')[0];

  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (obj['@graph'] && Array.isArray(obj['@graph'])) {
      obj['@graph'].forEach(visit);
    }
    const typeVal = String(obj['@type'] || '').toLowerCase();
    if (typeVal.includes('jobposting') && typeof obj.title === 'string') {
      const org = obj.hiringOrganization as Record<string, unknown> | undefined;
      const loc = obj.jobLocation as Record<string, unknown> | Array<Record<string, unknown>> | undefined;
      const firstLoc = Array.isArray(loc) ? loc[0] : loc;
      const addr = firstLoc?.address as Record<string, unknown> | undefined;
      const locText = [addr?.addressLocality, addr?.addressRegion, addr?.addressCountry]
        .filter((v) => typeof v === 'string' && v.trim())
        .join(', ');

      results.push({
        externalJobId: obj.identifier
          ? String((obj.identifier as Record<string, unknown>)?.value ?? obj.identifier)
          : undefined,
        companyName:
          companyOverride ||
          (typeof org?.name === 'string' ? org.name : undefined) ||
          hostCompany ||
          'Company',
        title: obj.title.trim(),
        description: stripHtml(String(obj.description || obj.title)),
        location: locText || undefined,
        employmentType: typeof obj.employmentType === 'string' ? obj.employmentType : undefined,
        applicationUrl: (() => {
          if (typeof obj.url !== 'string') return baseUrl;
          try {
            const p = new URL(obj.url).protocol;
            return p === 'http:' || p === 'https:' ? obj.url : baseUrl;
          } catch {
            return baseUrl;
          }
        })(),
        sourcePlatform: mapPlatformToJobSourceType(platform),
        atsPlatform: platform.toUpperCase(),
        postedAt: typeof obj.datePosted === 'string' ? obj.datePosted : undefined,
        expiresAt: typeof obj.validThrough === 'string' ? obj.validThrough : undefined,
        metadata: { syncedVia: 'jsonld', platform },
      });
    }
  };

  for (const match of scriptMatches) {
    try {
      const json = JSON.parse(match[1].trim());
      visit(json);
    } catch {
      // ignore malformed ld+json
    }
  }
  return results;
}

@Injectable()
export class JobSourcesService {
  private readonly logger = new Logger(JobSourcesService.name);

  async fetchPublicBoard(
    sourceType: string,
    boardToken: string,
    companyOverride?: string,
  ): Promise<JobDetails[]> {
    const upper = sourceType.trim().toUpperCase();
    if (upper === 'INTERNSHALA' || boardToken.toLowerCase().includes('internshala')) {
      throw new BadRequestException('Internshala sync is excluded per admin policy.');
    }

    const cleanToken = encodeURIComponent(boardToken.trim());

    if (upper === 'GREENHOUSE') {
      const url = `https://boards-api.greenhouse.io/v1/boards/${cleanToken}/jobs?content=true`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`Greenhouse API responded with ${res.status}`);
      const data = (await res.json()) as {
        jobs?: Array<{
          id: number;
          title: string;
          content?: string;
          absolute_url: string;
          location?: { name?: string };
          updated_at?: string;
        }>;
      };
      return (data.jobs ?? []).map((j) => ({
        externalJobId: String(j.id),
        companyName: companyOverride || boardToken,
        title: j.title,
        description: stripHtml(j.content || j.title),
        location: j.location?.name,
        applicationUrl: j.absolute_url,
        sourcePlatform: 'GREENHOUSE',
        atsPlatform: 'GREENHOUSE',
        postedAt: j.updated_at,
        metadata: { boardToken },
      }));
    }

    if (upper === 'LEVER') {
      const url = `https://api.lever.co/v0/postings/${cleanToken}?mode=json`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`Lever API responded with ${res.status}`);
      const items = (await res.json()) as Array<{
        id: string;
        text: string;
        descriptionPlain?: string;
        description?: string;
        hostedUrl: string;
        categories?: { location?: string; commitment?: string };
        createdAt?: number;
      }>;
      return items.map((j) => ({
        externalJobId: j.id,
        companyName: companyOverride || boardToken,
        title: j.text,
        description: j.descriptionPlain || stripHtml(j.description || j.text),
        location: j.categories?.location,
        employmentType: j.categories?.commitment,
        applicationUrl: j.hostedUrl,
        sourcePlatform: 'LEVER',
        atsPlatform: 'LEVER',
        postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : undefined,
        metadata: { boardToken },
      }));
    }

    if (upper === 'ASHBY') {
      const url = `https://api.ashbyhq.com/posting-api/job-board/${cleanToken}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`Ashby API responded with ${res.status}`);
      const data = (await res.json()) as {
        jobs?: Array<{
          id: string;
          title: string;
          descriptionPlain?: string;
          descriptionHtml?: string;
          jobUrl: string;
          location?: string;
          employmentType?: string;
          publishedAt?: string;
        }>;
      };
      return (data.jobs ?? []).map((j) => ({
        externalJobId: j.id,
        companyName: companyOverride || boardToken,
        title: j.title,
        description: j.descriptionPlain || stripHtml(j.descriptionHtml || j.title),
        location: j.location,
        employmentType: j.employmentType,
        applicationUrl: j.jobUrl,
        sourcePlatform: 'ASHBY',
        atsPlatform: 'ASHBY',
        postedAt: j.publishedAt,
        metadata: { boardToken },
      }));
    }

    if (upper === 'WORKABLE') {
      const url = `https://apply.workable.com/api/v1/widget/accounts/${cleanToken}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`Workable API responded with ${res.status}`);
      const data = (await res.json()) as {
        name?: string;
        jobs?: Array<{
          shortcode: string;
          title: string;
          url?: string;
          shortlink?: string;
          employment_type?: string;
          city?: string;
          country?: string;
          published_on?: string;
          telecommuting?: boolean;
        }>;
      };
      return (data.jobs ?? []).map((j) => ({
        externalJobId: j.shortcode,
        companyName: companyOverride || data.name || boardToken,
        title: j.title,
        description: `${j.title} (${j.employment_type || 'Role'})`,
        location: [j.city, j.country].filter(Boolean).join(', ') || undefined,
        employmentType: j.employment_type,
        workMode: j.telecommuting ? 'Remote' : undefined,
        applicationUrl:
          j.url || j.shortlink || `https://apply.workable.com/${cleanToken}/j/${j.shortcode}/`,
        sourcePlatform: 'MANUAL',
        atsPlatform: 'WORKABLE',
        postedAt: j.published_on,
        metadata: { boardToken },
      }));
    }

    if (upper === 'SMARTRECRUITERS') {
      const url = `https://api.smartrecruiters.com/v1/companies/${cleanToken}/postings?limit=50`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`SmartRecruiters API responded with ${res.status}`);
      const data = (await res.json()) as {
        content?: Array<{
          id: string;
          name: string;
          releasedDate?: string;
          company?: { name?: string };
          location?: { city?: string; country?: string; remote?: boolean };
          typeOfEmployment?: { label?: string };
        }>;
      };
      return (data.content ?? []).map((j) => ({
        externalJobId: j.id,
        companyName: companyOverride || j.company?.name || boardToken,
        title: j.name,
        description: `${j.name} at ${j.company?.name || boardToken}`,
        location: [j.location?.city, j.location?.country].filter(Boolean).join(', ') || undefined,
        employmentType: j.typeOfEmployment?.label,
        workMode: j.location?.remote ? 'Remote' : undefined,
        applicationUrl: `https://jobs.smartrecruiters.com/${cleanToken}/${j.id}`,
        sourcePlatform: 'MANUAL',
        atsPlatform: 'SMARTRECRUITERS',
        postedAt: j.releasedDate,
        metadata: { boardToken },
      }));
    }

    if (upper === 'PINPOINT') {
      const url = `https://${cleanToken}.pinpointhq.com/postings.json`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`Pinpoint API responded with ${res.status}`);
      const data = (await res.json()) as {
        data?: Array<{
          id: string;
          title: string;
          description?: string;
          url?: string;
          location?: { name?: string };
          employment_type?: string;
        }>;
      };
      return (data.data ?? []).map((j) => ({
        externalJobId: String(j.id),
        companyName: companyOverride || boardToken,
        title: j.title,
        description: stripHtml(j.description || j.title),
        location: j.location?.name,
        employmentType: j.employment_type,
        applicationUrl: j.url || `https://${cleanToken}.pinpointhq.com/postings/${j.id}`,
        sourcePlatform: 'MANUAL',
        atsPlatform: 'PINPOINT',
        metadata: { boardToken },
      }));
    }

    if (upper === 'BREEZY') {
      const url = `https://${cleanToken}.breezy.hr/json`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`Breezy API responded with ${res.status}`);
      const items = (await res.json()) as Array<{
        id: string;
        name: string;
        url: string;
        type?: { name?: string };
        location?: { name?: string; is_remote?: boolean };
        published_date?: string;
      }>;
      return items.map((j) => ({
        externalJobId: j.id,
        companyName: companyOverride || boardToken,
        title: j.name,
        description: `${j.name} (${j.type?.name || 'Full-time'})`,
        location: j.location?.name,
        workMode: j.location?.is_remote ? 'Remote' : undefined,
        employmentType: j.type?.name,
        applicationUrl: j.url,
        sourcePlatform: 'MANUAL',
        atsPlatform: 'BREEZY',
        postedAt: j.published_date,
        metadata: { boardToken },
      }));
    }

    if (upper === 'RECRUITEE') {
      const url = `https://${cleanToken}.recruitee.com/api/offers`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`Recruitee API responded with ${res.status}`);
      const data = (await res.json()) as {
        offers?: Array<{
          id: number;
          title: string;
          description?: string;
          careers_url: string;
          location?: string;
          remote?: boolean;
          employment_type_code?: string;
          created_at?: string;
        }>;
      };
      return (data.offers ?? []).map((j) => ({
        externalJobId: String(j.id),
        companyName: companyOverride || boardToken,
        title: j.title,
        description: stripHtml(j.description || j.title),
        location: j.location,
        workMode: j.remote ? 'Remote' : undefined,
        employmentType: j.employment_type_code,
        applicationUrl: j.careers_url,
        sourcePlatform: 'MANUAL',
        atsPlatform: 'RECRUITEE',
        postedAt: j.created_at,
        metadata: { boardToken },
      }));
    }

    if (upper === 'REMOTIVE') {
      const url = 'https://remotive.com/api/remote-jobs?limit=150';
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`Remotive API responded with ${res.status}`);
      const data = (await res.json()) as {
        jobs?: Array<{
          id: number;
          url: string;
          title: string;
          company_name: string;
          job_type?: string;
          publication_date?: string;
          candidate_required_location?: string;
          salary?: string;
          description?: string;
          tags?: string[];
        }>;
      };
      return (data.jobs ?? []).map((j) => {
        const nums = (j.salary || '').replace(/,/g, '').match(/\d{4,7}/g);
        const sMin = nums?.[0] ? Number(nums[0]) : undefined;
        const sMax = nums?.[1] ? Number(nums[1]) : undefined;
        return {
          externalJobId: String(j.id),
          companyName: companyOverride || j.company_name || 'Company',
          title: j.title,
          description: stripHtml(j.description || j.title),
          location: j.candidate_required_location || 'Remote',
          employmentType: j.job_type,
          workMode: 'Remote',
          ...(sMin ? { salaryMin: sMin } : {}),
          ...(sMax ? { salaryMax: sMax } : {}),
          applicationUrl: j.url,
          sourcePlatform: 'MANUAL',
          atsPlatform: 'REMOTIVE',
          postedAt: j.publication_date,
          metadata: { tags: j.tags ?? [], scrapedFrom: 'remotive.com' },
        };
      });
    }

    if (upper === 'ARBEITNOW') {
      const url = 'https://www.arbeitnow.com/api/job-board-api';
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error(`Arbeitnow API responded with ${res.status}`);
      const data = (await res.json()) as {
        data?: Array<{
          slug: string;
          company_name: string;
          title: string;
          description?: string;
          remote?: boolean;
          url: string;
          tags?: string[];
          job_types?: string[];
          location?: string;
          created_at?: number;
        }>;
      };
      return (data.data ?? []).map((j) => ({
        externalJobId: j.slug,
        companyName: companyOverride || j.company_name || 'Company',
        title: j.title,
        description: stripHtml(j.description || j.title),
        location: j.location || (j.remote ? 'Remote' : undefined),
        employmentType: j.job_types?.[0],
        workMode: j.remote ? 'Remote' : undefined,
        applicationUrl: j.url,
        sourcePlatform: 'MANUAL',
        atsPlatform: 'ARBEITNOW',
        postedAt: j.created_at ? new Date(j.created_at * 1000).toISOString() : undefined,
        metadata: { tags: j.tags ?? [], scrapedFrom: 'arbeitnow.com' },
      }));
    }

    if (upper === 'JOBICY') {
      const url = 'https://jobicy.com/api/v2/remote-jobs?count=50';
      const res = await fetch(url, {
        headers: { 'User-Agent': 'ApplyJobs-Scraper/1.0' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error(`Jobicy API responded with ${res.status}`);
      const data = (await res.json()) as {
        jobs?: Array<{
          id: number;
          url: string;
          jobTitle: string;
          companyName: string;
          jobType?: string[];
          jobGeo?: string;
          pubDate?: string;
          jobExcerpt?: string;
          jobDescription?: string;
        }>;
      };
      return (data.jobs ?? []).map((j) => ({
        externalJobId: String(j.id),
        companyName: companyOverride || j.companyName || 'Company',
        title: j.jobTitle,
        description: stripHtml(j.jobDescription || j.jobExcerpt || j.jobTitle),
        location: j.jobGeo || 'Remote',
        employmentType: j.jobType?.[0],
        workMode: 'Remote',
        applicationUrl: j.url,
        sourcePlatform: 'MANUAL',
        atsPlatform: 'JOBICY',
        postedAt: j.pubDate,
        metadata: { scrapedFrom: 'jobicy.com' },
      }));
    }

    throw new BadRequestException(
      `${upper} does not have a public token API; provide a Career URL to scrape jobs from ${upper}.`,
    );
  }

  private extractHtmlJobLinks(html: string, baseUrl: string, platform: string): JobDetails[] {
    const parsedBase = new URL(baseUrl);
    const hostCompany = parsedBase.hostname.replace(/^www\./, '').split('.')[0];
    const results: JobDetails[] = [];
    const seen = new Set<string>();
    const anchorRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;

    for (const m of html.matchAll(anchorRegex)) {
      const rawHref = (m[1] || '').trim();
      const titleText = stripHtml(m[2] || '').slice(0, 180);
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || titleText.length < 4) {
        continue;
      }
      let fullUrl: string;
      try {
        const parsedLink = new URL(rawHref, baseUrl);
        if (parsedLink.protocol !== 'http:' && parsedLink.protocol !== 'https:') continue;
        fullUrl = parsedLink.toString();
      } catch {
        continue;
      }
      if (fullUrl.toLowerCase().includes('internshala.com')) continue;
      if (!/(\/jobs?\/|\/careers?\/|\/positions?\/|\/openings?\/|\/roles?\/|\/apply|greenhouse\.io|lever\.co|ashbyhq\.com)/i.test(fullUrl)) {
        continue;
      }
      if (/^(apply|learn more|view all|jobs|careers|sign in|login|privacy|terms)/i.test(titleText)) {
        continue;
      }
      if (seen.has(fullUrl)) continue;
      seen.add(fullUrl);

      results.push({
        externalJobId: Buffer.from(fullUrl).toString('base64url').slice(0, 40),
        companyName: hostCompany || 'Company',
        title: titleText,
        description: `${titleText} — Scraped from ${parsedBase.hostname}`,
        applicationUrl: fullUrl,
        sourcePlatform: mapPlatformToJobSourceType(platform),
        atsPlatform: platform.toUpperCase(),
        metadata: { scrapedVia: 'html-links', sourceUrl: baseUrl },
      });
      if (results.length >= 100) break;
    }
    return results;
  }

  async scrapeCareerUrlListings(
    careerUrl: string,
    platformOverride?: string,
    companyName?: string,
    options?: { strictList?: boolean },
  ): Promise<JobDetails[]> {
    const meta = detectCareerPageMeta(careerUrl);
    const resolvedCompany = companyName?.trim() || meta.inferredCompany;
    const tokenPlatforms = new Set([
      'GREENHOUSE',
      'LEVER',
      'ASHBY',
      'WORKABLE',
      'SMARTRECRUITERS',
      'PINPOINT',
      'BREEZY',
      'RECRUITEE',
    ]);
    if (tokenPlatforms.has(meta.detectedPlatform) && meta.boardToken) {
      return this.fetchPublicBoard(meta.detectedPlatform, meta.boardToken, resolvedCompany);
    }

    const platform = (platformOverride || meta.detectedPlatform || 'CUSTOM_CAREER_URL').toUpperCase();
    const res = await safeFetch(careerUrl.trim(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ApplyJobs-Scraper/1.0)' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch career page (${res.status})`);
    }
    const html = await res.text();
    const jsonLd = extractJsonLdJobPostings(html, careerUrl.trim(), platform, resolvedCompany);
    if (jsonLd.length > 0) return jsonLd;

    const htmlLinks = this.extractHtmlJobLinks(html, careerUrl.trim(), platform).map((j) => ({
      ...j,
      ...(companyName?.trim() ? { companyName: companyName.trim() } : {}),
    }));
    if (htmlLinks.length > 0) return htmlLinks;

    if (options?.strictList) {
      return [];
    }

    const single = await this.importFromUrl(careerUrl.trim());
    return [{ ...single, ...(resolvedCompany ? { companyName: resolvedCompany } : {}), atsPlatform: platform }];
  }

  async syncFromAtsOrUrl(input: {
    platform: string;
    boardToken?: string;
    careerUrl?: string;
    companyName?: string;
  }): Promise<JobDetails[]> {
    const upper = input.platform.trim().toUpperCase();
    if (upper === 'INTERNSHALA' || (input.careerUrl || '').toLowerCase().includes('internshala.com')) {
      throw new BadRequestException('Internshala sync is excluded per admin policy.');
    }

    const tokenPlatforms = new Set([
      'GREENHOUSE',
      'LEVER',
      'ASHBY',
      'WORKABLE',
      'SMARTRECRUITERS',
      'PINPOINT',
      'BREEZY',
      'RECRUITEE',
    ]);

    if (tokenPlatforms.has(upper) && input.boardToken?.trim()) {
      return this.fetchPublicBoard(upper, input.boardToken.trim(), input.companyName?.trim());
    }

    const url = input.careerUrl?.trim();
    if (!url) {
      throw new BadRequestException(
        tokenPlatforms.has(upper)
          ? `Provide a board token (or career URL) for ${upper}.`
          : `Provide a public career page URL to sync from ${upper}.`,
      );
    }

    try {
      const res = await safeFetch(url, {
        headers: { 'User-Agent': 'ApplyJobs-ATS-Sync/1.0' },
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) {
        const html = await res.text();
        const jsonLdJobs = extractJsonLdJobPostings(html, url, upper, input.companyName?.trim());
        if (jsonLdJobs.length > 0) {
          return jsonLdJobs.slice(0, 50);
        }
      }
    } catch (err) {
      this.logger.debug(`Career page batch JSON-LD parse skipped for ${url}: ${err instanceof Error ? err.message : String(err)}`);
    }

    const single = await this.importFromUrl(url);
    return [
      {
        ...single,
        ...(input.companyName?.trim() ? { companyName: input.companyName.trim() } : {}),
        atsPlatform: upper,
      },
    ];
  }

  private enrichNormalizedJob(job: JobDetails): JobDetails {
    const titleLower = job.title.toLowerCase();
    const locLower = (job.location || '').toLowerCase();
    const descLower = (job.description || '').slice(0, 600).toLowerCase();

    let workMode = job.workMode;
    if (!workMode) {
      if (locLower.includes('remote') || titleLower.includes('remote')) {
        workMode = 'Remote';
      } else if (locLower.includes('hybrid') || titleLower.includes('hybrid')) {
        workMode = 'Hybrid';
      }
    }

    let employmentType = job.employmentType;
    if (!employmentType) {
      if (/\bintern\b|\binternship\b|\btrainee\b/i.test(job.title)) {
        employmentType = 'Internship';
      } else if (/\bcontract\b|\bfreelance\b/i.test(job.title)) {
        employmentType = 'Contract';
      } else if (descLower.includes('full-time') || descLower.includes('full time')) {
        employmentType = 'Full-time';
      }
    }

    return { ...job, workMode, employmentType };
  }

  private matchesBulkFilters(
    job: JobDetails,
    filters: {
      keywords: string[];
      categoryKeywordGroups: string[][];
      locations: string[];
      remoteOnly?: boolean;
      employmentType?: string;
      minSalary?: number;
      postedAfterMs?: number;
      postedBeforeMs?: number;
    },
  ): boolean {
    const titleLower = job.title.toLowerCase();
    const descLower = (job.description || '').toLowerCase();
    const companyLower = (job.companyName || '').toLowerCase();
    const locLower = (job.location || '').toLowerCase();
    const workModeLower = (job.workMode || '').toLowerCase();
    const empLower = (job.employmentType || '').toLowerCase();
    const haystack = `${titleLower} ${companyLower} ${descLower} ${empLower}`;

    if (filters.categoryKeywordGroups.length > 0) {
      const matchesAnyCategory = filters.categoryKeywordGroups.some((group) =>
        group.some((kw) => haystack.includes(kw)),
      );
      if (!matchesAnyCategory) return false;
    }

    if (filters.keywords.length > 0) {
      const anyMatch = filters.keywords.some((kw) => haystack.includes(kw));
      if (!anyMatch) return false;
    }

    if (filters.locations.length > 0) {
      const anyLoc = filters.locations.some(
        (loc) => locLower.includes(loc) || workModeLower.includes(loc),
      );
      if (!anyLoc) return false;
    }

    if (filters.remoteOnly) {
      const isRemote =
        workModeLower.includes('remote') ||
        locLower.includes('remote') ||
        titleLower.includes('remote');
      if (!isRemote) return false;
    }

    if (filters.employmentType && filters.employmentType !== 'ALL') {
      if (filters.employmentType === 'INTERNSHIP') {
        const isIntern = empLower.includes('intern') || /\bintern\b|\binternship\b|\btrainee\b/i.test(job.title);
        if (!isIntern) return false;
      } else if (filters.employmentType === 'CONTRACT') {
        const isContract = empLower.includes('contract') || /\bcontract\b/i.test(job.title);
        if (!isContract) return false;
      } else if (filters.employmentType === 'FULL_TIME') {
        const isInternOrContract = /\bintern\b|\binternship\b|\bcontract\b/i.test(job.title);
        if (isInternOrContract && !empLower.includes('full')) return false;
      }
    }

    if (typeof filters.minSalary === 'number' && filters.minSalary > 0) {
      const effectiveSalary = job.salaryMax ?? job.salaryMin ?? null;
      if (effectiveSalary !== null && effectiveSalary < filters.minSalary) {
        return false;
      }
    }

    if (filters.postedAfterMs !== undefined || filters.postedBeforeMs !== undefined) {
      if (!job.postedAt) return false;
      const postedMs = Date.parse(job.postedAt);
      if (!Number.isFinite(postedMs)) return false;
      if (filters.postedAfterMs !== undefined && postedMs < filters.postedAfterMs) return false;
      if (filters.postedBeforeMs !== undefined && postedMs > filters.postedBeforeMs) return false;
    }

    return true;
  }

  private resolveBulkFilterContext(input: {
    keyword?: string;
    categories?: string[];
    location?: string;
    remoteOnly?: boolean;
    employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
    minSalary?: number;
    postedAfter?: string;
    postedBefore?: string;
    postedWithinDays?: number;
  }) {
    const keywords = (input.keyword || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const categoryIds = (input.categories || []).map((c) => c.trim().toUpperCase()).filter(Boolean);
    const categoryKeywordGroups = ADMIN_SYNC_ROLE_PRESETS.filter((p) =>
      categoryIds.includes(p.id),
    ).map((p) => p.keywords.map((k) => k.toLowerCase()));

    const locations = (input.location || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    let postedAfterMs: number | undefined;
    if (input.postedAfter?.trim()) {
      const ts = Date.parse(input.postedAfter.trim());
      if (Number.isFinite(ts)) postedAfterMs = ts;
    } else if (typeof input.postedWithinDays === 'number' && input.postedWithinDays > 0) {
      postedAfterMs = Date.now() - input.postedWithinDays * 24 * 60 * 60 * 1000;
    }

    let postedBeforeMs: number | undefined;
    if (input.postedBefore?.trim()) {
      const rawBefore = input.postedBefore.trim();
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(rawBefore) ? `${rawBefore}T23:59:59.999Z` : rawBefore;
      const ts = Date.parse(iso);
      if (Number.isFinite(ts)) postedBeforeMs = ts;
    }

    return {
      keywords,
      categoryIds,
      categoryKeywordGroups,
      locations,
      remoteOnly: input.remoteOnly,
      employmentType: input.employmentType,
      minSalary: input.minSalary,
      postedAfterMs,
      postedBeforeMs,
    };
  }

  async testAndFilterCareerPage(input: {
    url: string;
    companyName?: string | null;
    platform?: string | null;
    syncGroup?: string | null;
    keyword?: string;
    categories?: string[];
    location?: string;
    remoteOnly?: boolean;
    employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
    postedAfter?: string;
    postedBefore?: string;
    postedWithinDays?: number;
    maxJobs?: number;
  }): Promise<{
    ok: boolean;
    url: string;
    companyName: string;
    detectedPlatform: string;
    boardToken: string | null;
    totalFetched: number;
    matchedCount: number;
    sampleTitles: string[];
    durationMs: number;
    error: string | null;
    jobs: JobDetails[];
  }> {
    const started = Date.now();
    try {
      const meta = detectCareerPageMeta(input.url);
      const companyName = input.companyName?.trim() || meta.inferredCompany;
      const platform = input.platform?.trim().toUpperCase() || meta.detectedPlatform;
      const raw = await this.scrapeCareerUrlListings(meta.normalizedUrl, platform, companyName, {
        strictList: true,
      });

      const filterCtx = this.resolveBulkFilterContext(input);
      const enriched = raw.map((j) => this.enrichNormalizedJob(j));
      const matched = enriched.filter((j) => this.matchesBulkFilters(j, filterCtx));

      const seenUrls = new Set<string>();
      const seenCt = new Set<string>();
      const uniqueJobs: JobDetails[] = [];
      const maxJobs = Math.min(Math.max(Number(input.maxJobs || 200), 1), 300);

      for (const item of matched) {
        const urlKey = normalizeCanonicalJobUrl(item.applicationUrl);
        const ctKey = normalizeCompanyTitleKey(item.companyName, item.title);
        if ((urlKey && seenUrls.has(urlKey)) || (ctKey && seenCt.has(ctKey))) {
          continue;
        }
        if (urlKey) seenUrls.add(urlKey);
        if (ctKey) seenCt.add(ctKey);
        if (uniqueJobs.length < maxJobs) {
          uniqueJobs.push({
            ...item,
            syncGroup: inferSyncGroup(
              item.title,
              item.description,
              input.syncGroup,
              filterCtx.categoryIds,
            ),
          });
        }
      }

      const ok = enriched.length > 0;
      return {
        ok,
        url: meta.normalizedUrl,
        companyName,
        detectedPlatform: platform,
        boardToken: meta.boardToken,
        totalFetched: enriched.length,
        matchedCount: uniqueJobs.length,
        sampleTitles: uniqueJobs.slice(0, 5).map((j) => j.title),
        durationMs: Date.now() - started,
        error: ok
          ? null
          : 'Reachable HTTP 200, but 0 structured job links/JSON-LD roles found (try direct Greenhouse/Lever/Ashby board URL if client-rendered).',
        jobs: uniqueJobs,
      };
    } catch (err) {
      let fallbackCompany = input.companyName?.trim() || 'Company';
      let fallbackPlat = input.platform?.trim().toUpperCase() || 'CUSTOM_CAREER_URL';
      try {
        const meta = detectCareerPageMeta(input.url);
        fallbackCompany = input.companyName?.trim() || meta.inferredCompany;
        fallbackPlat = input.platform?.trim().toUpperCase() || meta.detectedPlatform;
      } catch {
        // ignore URL/internshala fallback parse error
      }
      return {
        ok: false,
        url: input.url.trim(),
        companyName: fallbackCompany,
        detectedPlatform: fallbackPlat,
        boardToken: null,
        totalFetched: 0,
        matchedCount: 0,
        sampleTitles: [],
        durationMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'Career page fetch failed',
        jobs: [],
      };
    }
  }

  /**
   * Bulk-syncs jobs from one ATS platform (or all curated token ATS platforms) WITHOUT needing
   * a manual link per job, applying role-category, custom keyword, date range, location, remote,
   * and role-type filters while deduplicating across boards. Internshala is strictly blocked.
   */
  async syncBulkWithoutLink(input: {
    platform: string;
    boardTokens?: string[];
    careerUrl?: string;
    keyword?: string;
    categories?: string[];
    syncGroup?: string;
    location?: string;
    remoteOnly?: boolean;
    employmentType?: 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT';
    minSalary?: number;
    postedAfter?: string;
    postedBefore?: string;
    postedWithinDays?: number;
    maxJobs?: number;
  }): Promise<{
    platform: string;
    boardsScanned: number;
    boardsSucceeded: number;
    fetchedTotal: number;
    matchedCount: number;
    inBatchDuplicatesRemoved: number;
    jobs: JobDetails[];
    boardBreakdown: Array<{ platform: string; token: string; company: string; fetched: number; matched: number }>;
  }> {
    const upper = input.platform.trim().toUpperCase();
    if (upper === 'INTERNSHALA' || (input.careerUrl || '').toLowerCase().includes('internshala.com')) {
      throw new BadRequestException('Internshala sync is excluded per admin policy.');
    }

    const targets: Array<{ platform: string; token: string; company: string; careerUrl?: string }> = [];
    if (input.careerUrl?.trim()) {
      targets.push({
        platform: upper,
        token: input.careerUrl.trim(),
        company: new URL(input.careerUrl.trim()).hostname.replace(/^www\./, ''),
        careerUrl: input.careerUrl.trim(),
      });
    } else if (upper === 'REMOTIVE' || upper === 'ARBEITNOW' || upper === 'JOBICY') {
      targets.push({ platform: upper, token: 'public-feed', company: upper });
    } else if (upper === 'ALL_OPEN_FEEDS') {
      targets.push({ platform: 'REMOTIVE', token: 'public-feed', company: 'Remotive' });
      targets.push({ platform: 'ARBEITNOW', token: 'public-feed', company: 'Arbeitnow' });
      targets.push({ platform: 'JOBICY', token: 'public-feed', company: 'Jobicy' });
    } else if (upper === 'ALL_PLATFORMS') {
      targets.push({ platform: 'REMOTIVE', token: 'public-feed', company: 'Remotive' });
      targets.push({ platform: 'ARBEITNOW', token: 'public-feed', company: 'Arbeitnow' });
      targets.push({ platform: 'JOBICY', token: 'public-feed', company: 'Jobicy' });
      for (const [plat, entries] of Object.entries(CURATED_ATS_BOARD_TOKENS)) {
        for (const entry of entries) {
          targets.push({ platform: plat, token: entry.token, company: entry.company });
        }
      }
    } else if (upper === 'ALL_TOKEN_ATS') {
      for (const [plat, entries] of Object.entries(CURATED_ATS_BOARD_TOKENS)) {
        for (const entry of entries) {
          targets.push({ platform: plat, token: entry.token, company: entry.company });
        }
      }
    } else if (input.boardTokens && input.boardTokens.length > 0) {
      for (const rawToken of input.boardTokens) {
        const clean = rawToken.trim();
        if (!clean) continue;
        if (clean.toLowerCase().includes('internshala')) {
          throw new BadRequestException('Internshala sync is excluded per admin policy.');
        }
        targets.push({ platform: upper, token: clean, company: clean });
      }
    } else {
      const catalog = CURATED_ATS_BOARD_TOKENS[upper];
      if (!catalog || catalog.length === 0) {
        throw new BadRequestException(
          `${upper} requires a board token or Career Page URL to scrape listings.`,
        );
      }
      for (const entry of catalog) {
        targets.push({ platform: upper, token: entry.token, company: entry.company });
      }
    }

    const filterCtx = this.resolveBulkFilterContext(input);
    const { categoryIds } = filterCtx;

    const maxJobs = Math.min(Math.max(Number(input.maxJobs || 150), 1), 500);

    const matchedJobs: JobDetails[] = [];
    const seenUrls = new Set<string>();
    const seenCompanyTitles = new Set<string>();
    let inBatchDuplicatesRemoved = 0;
    const boardBreakdown: Array<{
      platform: string;
      token: string;
      company: string;
      fetched: number;
      matched: number;
    }> = [];
    let boardsSucceeded = 0;
    let fetchedTotal = 0;

    // Query boards/scrapers in bounded parallel batches of 6
    for (let i = 0; i < targets.length; i += 6) {
      if (matchedJobs.length >= maxJobs) break;
      const chunk = targets.slice(i, i + 6);
      const settled = await Promise.allSettled(
        chunk.map((t) =>
          t.careerUrl
            ? this.scrapeCareerUrlListings(t.careerUrl, t.platform)
            : this.fetchPublicBoard(t.platform, t.token, t.company),
        ),
      );

      settled.forEach((outcome, idx) => {
        const target = chunk[idx];
        if (outcome.status !== 'fulfilled') {
          this.logger.debug(
            `Bulk ATS board skipped (${target.platform}/${target.token}): ${
              outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)
            }`,
          );
          return;
        }
        boardsSucceeded += 1;
        const enriched = outcome.value.map((j) => this.enrichNormalizedJob(j));
        fetchedTotal += enriched.length;

        const filtered = enriched.filter((j) => this.matchesBulkFilters(j, filterCtx));

        let uniqueMatchedForBoard = 0;
        for (const item of filtered) {
          const urlKey = normalizeCanonicalJobUrl(item.applicationUrl);
          const ctKey = normalizeCompanyTitleKey(item.companyName, item.title);
          if ((urlKey && seenUrls.has(urlKey)) || (ctKey && seenCompanyTitles.has(ctKey))) {
            inBatchDuplicatesRemoved += 1;
            continue;
          }
          if (urlKey) seenUrls.add(urlKey);
          if (ctKey) seenCompanyTitles.add(ctKey);

          uniqueMatchedForBoard += 1;
          if (matchedJobs.length < maxJobs) {
            matchedJobs.push({
              ...item,
              syncGroup: inferSyncGroup(item.title, item.description, input.syncGroup, categoryIds),
            });
          }
        }

        boardBreakdown.push({
          platform: target.platform,
          token: target.token,
          company: target.company,
          fetched: enriched.length,
          matched: uniqueMatchedForBoard,
        });
      });
    }

    return {
      platform: upper,
      boardsScanned: targets.length,
      boardsSucceeded,
      fetchedTotal,
      matchedCount: matchedJobs.length,
      inBatchDuplicatesRemoved,
      jobs: matchedJobs,
      boardBreakdown,
    };
  }

  async importFromUrl(url: string): Promise<JobDetails> {
    const adapter = await detectATSAdapter(url);
    const coreSources = new Set<JobSourceType>([
      'GREENHOUSE',
      'LEVER',
      'ASHBY',
      'WORKDAY',
      'LINKEDIN',
      'MANUAL',
    ]);
    const sourcePlatform: JobSourceType =
      adapter && coreSources.has(adapter.platform as JobSourceType)
        ? (adapter.platform as JobSourceType)
        : 'MANUAL';
    let details: JobDetails;

    if (adapter) {
      details = await adapter.extractJobDetails(url);
    } else {
      const parsed = new URL(url);
      details = {
        companyName: parsed.hostname.replace(/^www\./, ''),
        title: 'Imported Job Posting',
        description: `Job posting imported from ${url}`,
        applicationUrl: url,
        sourcePlatform: 'MANUAL',
      };
    }

    if (sourcePlatform !== 'LINKEDIN') {
      try {
        const res = await safeFetch(url, {
          headers: { 'User-Agent': 'ApplyJobs-JobImporter/1.0' },
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          const html = await res.text();
          const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
          const descMatch =
            html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
            html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
          if (titleMatch?.[1] && details.title === 'Imported Job Posting') {
            details.title = titleMatch[1].trim().slice(0, 200);
          }
          if (descMatch?.[1] && details.description.startsWith('Job posting imported')) {
            details.description = descMatch[1].trim();
          }
        }
      } catch (err) {
        this.logger.debug(`Public metadata fetch skipped for ${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return {
      ...details,
      sourcePlatform,
      atsPlatform: adapter?.platform ?? sourcePlatform,
    };
  }
}

@Module({
  providers: [JobSourcesService],
  exports: [JobSourcesService],
})
export class JobSourcesModule {}
