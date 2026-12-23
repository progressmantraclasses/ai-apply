import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { AcademicProfile, CandidatePreferences } from '@applypilot/shared-types';
import { AutoApplyService } from '../auto-apply/auto-apply.module';
import { canUserAccessJob } from '../common/job-access';
import { CacheService } from '../common/cache.module';
import { CoverLettersService } from '../cover-letters/cover-letters.module';
import { MatchingService } from '../matching/matching.module';
import { buildResumeGaps, cityClusters, dedupeKey, jobFeatures, scorePrepared } from '../matching/scoring';
import { PrismaService } from '../prisma/prisma.module';
import { type CalendarEvent, hiringSeasons } from './calendar';
import { profileCompleteness } from './completeness';
import { checkEligibility } from './eligibility';
import { diagnoseFailure } from './failure-recovery';
import { buildInsights, followUpDraft } from './insights';
import { buildInterviewPrep } from './interview-prep';
import { buildReferralHints } from './referral';
import { type RoutableResume, pickBestResume } from './resume-routing';
import { buildRoadmap } from './roadmap';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Does a job location fall inside any wanted city (aliases and same-area cities count)? */
export function locationInCities(loc: string | null | undefined, wanted: string[]): boolean {
  if (!loc) return false;
  const l = loc.toLowerCase();
  if (wanted.some((w) => w.trim().length > 2 && l.includes(w.toLowerCase().trim()))) return true;
  const jobClusters = new Set(cityClusters(loc));
  return wanted.some((w) => cityClusters(w).some((c) => jobClusters.has(c)));
}

@Injectable()
export class CareerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly matching: MatchingService,
    private readonly coverLetters: CoverLettersService,
    private readonly autoApply: AutoApplyService,
    private readonly cache: CacheService,
  ) {}

  private async requireJob(jobId: string, userId?: string) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId }, include: { source: true } });
    if (!job || !canUserAccessJob(job, userId)) throw new NotFoundException('Job not found');
    return job;
  }

  async completeness(userId: string, profileId?: string) {
    const [candidate, resumeCount] = await Promise.all([
      this.matching.loadCandidate(userId, profileId),
      this.prisma.resume.count({ where: { userId, kind: { not: 'TAILORED' } } }),
    ]);
    if (!candidate) {
      return profileCompleteness(
        { fullName: '', email: null, phone: null, location: null, currentDesignation: null, experienceYears: null, preferences: null },
        { hasResume: false },
      );
    }
    return profileCompleteness({ ...candidate.profile, preferences: candidate.profile.preferences as CandidatePreferences | null }, { hasResume: resumeCount > 0 });
  }

  /** In-app replacement for a daily digest: the best fresh jobs right now. */
  async topPicks(userId: string, refresh = false) {
    // The key carries a version of the profile, resume and job history, so any change shows up on the next request.
    const context = await this.matching.rankingContext(userId);
    if (!context) return [];
    const key = `top-picks:${userId}:${context.version}`;
    if (refresh) await this.cache.del(key);
    return this.cache.getOrSet(key, 300, async () => {
      const recs = await this.matching.recommendations(userId, undefined, undefined, context);
      return recs.slice(0, 10).map(({ job, match }) => ({
        jobId: job.id,
        title: job.title,
        companyName: job.companyName,
        location: job.location,
        applicationUrl: job.applicationUrl,
        postedAt: job.postedAt ?? job.createdAt,
        matchScore: match.matchScore,
        confidence: match.confidence,
        reasons: match.reasons.slice(0, 4),
        resumeGaps: match.resumeGaps ?? [],
      }));
    });
  }

  async eligibility(userId: string, jobId: string) {
    const [job, candidate] = await Promise.all([this.requireJob(jobId, userId), this.matching.loadCandidate(userId)]);
    const academics = (candidate?.profile.preferences as CandidatePreferences | null)?.academics as AcademicProfile | undefined;
    return { jobId, ...checkEligibility(`${job.title}\n${job.description}`, academics) };
  }

  /** Warns before applying twice to the same posting (listed by another source) or hammering one company. */
  async duplicateCheck(userId: string, jobId: string) {
    const [job, mine] = await Promise.all([
      this.requireJob(jobId, userId),
      this.prisma.application.findMany({
        where: { userId, status: { not: 'SAVED' } },
        select: { id: true, status: true, createdAt: true, submittedAt: true, job: { select: { id: true, title: true, companyName: true, location: true } } },
        orderBy: { createdAt: 'desc' },
        take: 300,
      }),
    ]);
    const key = dedupeKey(job);
    const company = norm(job.companyName);
    const sameRole = mine.filter((a) => a.job.id === job.id || dedupeKey(a.job) === key);
    const recentSameCompany = mine.filter(
      (a) => norm(a.job.companyName) === company && a.job.id !== job.id && Date.now() - a.createdAt.getTime() < 30 * 86_400_000,
    );
    const level: 'BLOCK' | 'WARN' | 'NONE' = sameRole.length ? 'BLOCK' : recentSameCompany.length >= 2 ? 'WARN' : 'NONE';
    return {
      level,
      message:
        level === 'BLOCK'
          ? `You already applied to this role at ${job.companyName}.`
          : level === 'WARN'
            ? `You applied to ${recentSameCompany.length} other roles at ${job.companyName} in the last 30 days. Too many can look like spam.`
            : null,
      sameRole: sameRole.map((a) => ({ applicationId: a.id, status: a.status, appliedAt: a.submittedAt ?? a.createdAt })),
      recentSameCompany: recentSameCompany.map((a) => ({ applicationId: a.id, title: a.job.title, status: a.status })),
    };
  }

  private async userResumes(userId: string): Promise<RoutableResume[]> {
    const rows = await this.prisma.resume.findMany({ where: { userId, parseStatus: { not: 'FAILED' } }, orderBy: { createdAt: 'desc' }, take: 40, select: { id: true, fileName: true, kind: true, isDefault: true, jobId: true, parsedData: true } });
    return rows.map((r) => {
      const pd = (r.parsedData as { skills?: string[]; currentDesignation?: string } | null) ?? {};
      return { id: r.id, fileName: r.fileName, kind: r.kind, isDefault: r.isDefault, jobId: r.jobId, skills: pd.skills ?? [], designation: pd.currentDesignation ?? null };
    });
  }

  async chooseResume(userId: string, jobId: string) {
    const [job, resumes] = await Promise.all([this.requireJob(jobId, userId), this.userResumes(userId)]);
    return pickBestResume(resumes, job);
  }

  /** Everything needed to apply to one job in one place. Nothing is submitted. */
  async applyPack(userId: string, jobId: string, opts: { profileId?: string; coverLetter: boolean; queue: boolean }) {
    const [job, candidate, duplicate, resumes] = await Promise.all([
      this.requireJob(jobId, userId),
      this.matching.loadCandidate(userId, opts.profileId),
      this.duplicateCheck(userId, jobId),
      this.userResumes(userId),
    ]);
    if (!candidate) throw new BadRequestException('Create your profile first.');
    const prefs = candidate.profile.preferences as CandidatePreferences | null;

    const computed = this.matching.scoreForCandidate(candidate, job);
    const eligibility = checkEligibility(`${job.title}\n${job.description}`, prefs?.academics);
    const resume = pickBestResume(resumes, job);

    const warnings: string[] = [];
    if (job.linkStatus === 'DEAD') warnings.push('This job link looks closed. Check the company page before applying.');
    if (duplicate.message) warnings.push(duplicate.message);
    if (eligibility.verdict === 'NOT_ELIGIBLE') warnings.push(eligibility.summary);
    if (computed.scamSignals.length) warnings.push(`Possible scam signs: ${computed.scamSignals.join('; ')}`);
    if (!resume.resumeId) warnings.push('Upload a resume first.');

    let coverLetter: { id: string; text: string } | null = null;
    let coverLetterError: string | null = null;
    if (opts.coverLetter) {
      try {
        const letter = await this.coverLetters.generate(userId, {
          jobId,
          profileId: candidate.profile.id,
          variant: 'FULL',
          angle: 'balanced',
          resumeId: resume.resumeId ?? undefined,
        });
        coverLetter = { id: letter.id, text: letter.text };
      } catch (err) {
        coverLetterError = err instanceof Error ? err.message : 'Cover letter could not be written';
      }
    }

    // Standard answers come only from what the user entered. Anything unknown is listed, never invented.
    const p = candidate.profile;
    const s = prefs?.screening;
    const answers: Array<{ question: string; answer: string | null; field: string }> = [
      { question: 'Notice period / availability', answer: p.noticePeriod ?? s?.earliestStartDate ?? null, field: 'noticePeriod' },
      { question: 'Expected salary / stipend', answer: p.expectedSalary ?? (s?.salaryMin ? `${s.salaryCurrency ?? ''} ${s.salaryMin}`.trim() : null), field: 'expectedSalary' },
      { question: 'Willing to relocate?', answer: s?.willingToRelocate ?? null, field: 'willingToRelocate' },
      { question: 'Authorised to work in India?', answer: s?.authorizedToWork ?? null, field: 'authorizedToWork' },
      { question: 'Current location', answer: p.location ?? null, field: 'location' },
      { question: 'Years of experience', answer: p.experienceYears !== null && p.experienceYears !== undefined ? String(p.experienceYears) : null, field: 'experienceYears' },
    ];
    const needsInput = answers.filter((a) => !a.answer).map((a) => a.field);

    let queued = false;
    if (opts.queue && job.applicationUrl && duplicate.level !== 'BLOCK' && resume.resumeId) {
      await this.autoApply.enqueue(userId, { jobIds: [job.id], profileId: candidate.profile.id, resumeMode: 'SELECTED', resumeId: resume.resumeId });
      queued = true;
    }

    return {
      job: { id: job.id, title: job.title, companyName: job.companyName, location: job.location, applicationUrl: job.applicationUrl },
      match: {
        matchScore: computed.matchScore,
        confidence: computed.confidence,
        reasons: computed.reasons,
        resumeGaps: computed.resumeGaps ?? buildResumeGaps(computed.missingSkills),
      },
      resume,
      coverLetter,
      coverLetterError,
      answers,
      needsInput,
      eligibility: { verdict: eligibility.verdict, summary: eligibility.summary, checks: eligibility.checks },
      duplicate: { level: duplicate.level, message: duplicate.message },
      warnings,
      queued,
      checklist: [
        'Read the job description once more.',
        `Resume: ${resume.resumeId ? resume.reason : 'upload one'}.`,
        coverLetter ? 'Read and edit the cover letter so it sounds like you.' : 'Cover letter is optional for this job.',
        needsInput.length ? `Fill these in your profile for faster forms: ${needsInput.join(', ')}.` : 'Your standard answers are ready.',
        'Review every auto-filled field, then press Submit yourself.',
      ],
    };
  }

  /** Skills missing most often across the user's best-fit jobs, with free resources. */
  async roadmap(userId: string) {
    const top = (await this.matching.recommendations(userId)).slice(0, 25);
    return { analysedJobs: top.length, skills: buildRoadmap(top.map((r) => r.match.missingSkills)) };
  }

  async interviewPrep(userId: string, jobId: string) {
    const [job, candidate] = await Promise.all([this.requireJob(jobId, userId), this.matching.loadCandidate(userId)]);
    const projects = (candidate?.profile.projects ?? []).slice(0, 3);
    return {
      jobId,
      title: job.title,
      company: job.companyName,
      ...buildInterviewPrep({
        title: job.title,
        company: job.companyName,
        description: job.description,
        isInternship: job.jobType === 'INTERNSHIP',
        candidateProjects: projects.map((p) => p.title),
      }),
    };
  }

  private async appRows(userId: string) {
    const rows = await this.prisma.application.findMany({
      where: { userId },
      include: { job: { select: { title: true, companyName: true, jobType: true } } },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return rows.map((a) => ({
      id: a.id,
      status: a.status as string,
      createdAt: a.createdAt,
      submittedAt: a.submittedAt,
      updatedAt: a.updatedAt,
      followUpAt: a.followUpAt,
      title: a.job.title,
      companyName: a.job.companyName,
      jobType: a.job.jobType,
    }));
  }

  async insights(userId: string) {
    return buildInsights(await this.appRows(userId));
  }

  async followUps(userId: string) {
    const [rows, candidate] = await Promise.all([this.appRows(userId), this.matching.loadCandidate(userId)]);
    return buildInsights(rows, new Date(), 7).needsFollowUp.map((f) => ({
      ...f,
      draft: followUpDraft({ candidateName: candidate?.profile.fullName ?? 'Candidate', title: f.title, company: f.companyName, daysSince: f.daysSince }),
    }));
  }

  async calendar(userId: string): Promise<CalendarEvent[]> {
    const apps = await this.prisma.application.findMany({
      where: { userId, status: { notIn: ['REJECTED', 'WITHDRAWN', 'OFFER'] } },
      include: { job: { select: { id: true, title: true, companyName: true, expiresAt: true } } },
      take: 200,
    });
    const events: CalendarEvent[] = [];
    for (const a of apps) {
      const label = `${a.job.title} at ${a.job.companyName}`;
      if (a.followUpAt) events.push({ date: a.followUpAt.toISOString().slice(0, 10), kind: 'FOLLOW_UP', title: `Follow up: ${label}`, applicationId: a.id, jobId: a.job.id });
      if (['SAVED', 'SHORTLISTED', 'READY_TO_APPLY'].includes(a.status) && a.job.expiresAt && a.job.expiresAt.getTime() > Date.now()) {
        events.push({ date: a.job.expiresAt.toISOString().slice(0, 10), kind: 'DEADLINE', title: `Apply before it closes: ${label}`, applicationId: a.id, jobId: a.job.id });
      }
      const when = (a.interviewDetails as { date?: string } | null)?.date;
      if (when && !Number.isNaN(Date.parse(when))) events.push({ date: new Date(when).toISOString().slice(0, 10), kind: 'INTERVIEW', title: `Interview: ${label}`, applicationId: a.id, jobId: a.job.id });
    }
    return [...events, ...hiringSeasons()].sort((x, y) => x.date.localeCompare(y.date));
  }

  async referralHints(userId: string, jobId: string) {
    const [job, candidate] = await Promise.all([this.requireJob(jobId, userId), this.matching.loadCandidate(userId)]);
    // Dates are free text ("Jun 2023"), so compare the year in them rather than the strings.
    const endYear = (d?: string | null) => (/present/i.test(d ?? '') ? 9999 : Number(/\d{4}/.exec(d ?? '')?.[0] ?? 0));
    const edu = [...(candidate?.profile.educations ?? [])].sort((a, b) => endYear(b.endDate) - endYear(a.endDate))[0] ?? null;
    const computed = candidate ? this.matching.scoreForCandidate(candidate, job) : null;
    return buildReferralHints({
      company: job.companyName,
      jobTitle: job.title,
      candidateName: candidate?.profile.fullName ?? 'Your name',
      college: edu?.institution ?? null,
      topSkill: computed?.matchedSkills[0] ?? null,
    });
  }

  /** Score a job that is not saved yet (e.g. the page open in the browser extension). Nothing is stored. */
  async quickMatch(userId: string, input: { title: string; company: string; description: string; location?: string }) {
    const candidate = await this.matching.loadCandidate(userId);
    if (!candidate) throw new BadRequestException('Create your profile first.');
    const prefs = candidate.profile.preferences as CandidatePreferences | null;
    const job = {
      title: input.title,
      companyName: input.company,
      description: input.description,
      location: input.location ?? null,
      employmentType: null,
      workMode: null,
      postedAt: new Date(),
      createdAt: new Date(),
    };
    const features = jobFeatures(job);
    const r = scorePrepared(this.matching.prepare(candidate), job, features);
    return {
      matchScore: r.matchScore,
      confidence: r.confidence,
      reasons: r.reasons.slice(0, 5),
      missingSkills: r.missingSkills.slice(0, 5),
      excludedReason: r.excludedReason,
      scam: features.scam.risk,
      eligibility: checkEligibility(features.eligibility, prefs?.academics).verdict,
    };
  }

  async diagnoseQueueItem(userId: string, itemId: string) {
    const item = await this.prisma.autoApplyQueueItem.findFirst({ where: { id: itemId, userId }, include: { job: { select: { title: true, companyName: true, applicationUrl: true } } } });
    if (!item) throw new NotFoundException('Queue item not found');
    return { itemId, status: item.status, job: item.job, ...diagnoseFailure(item.errorMessage, item.missingFields) };
  }

  async retryQueueItem(userId: string, itemId: string) {
    const item = await this.prisma.autoApplyQueueItem.findFirst({ where: { id: itemId, userId } });
    if (!item) throw new NotFoundException('Queue item not found');
    if (!['FAILED', 'NEEDS_USER', 'SKIPPED'].includes(item.status)) throw new BadRequestException('Only failed or skipped items can be retried.');
    return this.prisma.autoApplyQueueItem.update({ where: { id: itemId }, data: { status: 'QUEUED', errorMessage: null, completedAt: null, startedAt: null } });
  }
}
