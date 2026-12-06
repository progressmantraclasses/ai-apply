import { Injectable, Logger, Module } from '@nestjs/common';
import type { JobDetails, JobSourceType } from '@applypilot/shared-types';
import { detectATSAdapter } from '@applypilot/ats-adapters';

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

@Injectable()
export class JobSourcesService {
  private readonly logger = new Logger(JobSourcesService.name);

  async fetchPublicBoard(
    sourceType: 'GREENHOUSE' | 'LEVER' | 'ASHBY',
    boardToken: string,
    companyOverride?: string,
  ): Promise<JobDetails[]> {
    const cleanToken = encodeURIComponent(boardToken.trim());
    if (sourceType === 'GREENHOUSE') {
      const url = `https://boards-api.greenhouse.io/v1/boards/${cleanToken}/jobs?content=true`;
      const res = await fetch(url);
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
        postedAt: j.updated_at,
        metadata: { boardToken },
      }));
    }

    if (sourceType === 'LEVER') {
      const url = `https://api.lever.co/v0/postings/${cleanToken}?mode=json`;
      const res = await fetch(url);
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
        postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : undefined,
        metadata: { boardToken },
      }));
    }

    // ASHBY
    const url = `https://api.ashbyhq.com/posting-api/job-board/${cleanToken}`;
    const res = await fetch(url);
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
      postedAt: j.publishedAt,
      metadata: { boardToken },
    }));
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

    // Attempt safe public HTML metadata fetch only for non-authenticated public pages (never LinkedIn scraping)
    if (sourcePlatform !== 'LINKEDIN') {
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': 'ApplyPilot-JobImporter/1.0' },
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
    };
  }
}

@Module({
  providers: [JobSourcesService],
  exports: [JobSourcesService],
})
export class JobSourcesModule {}
