import { profileCompleteness } from '../src/career/completeness';
import { checkEligibility, extractEligibility } from '../src/career/eligibility';
import { classifyCompanyType } from '../src/career/company-type';
import { classifyLink } from '../src/career/link-health';
import { buildRoadmap } from '../src/career/roadmap';
import { buildInterviewPrep } from '../src/career/interview-prep';
import { buildInsights, followUpDraft } from '../src/career/insights';
import { pickBestResume } from '../src/career/resume-routing';
import { diagnoseFailure } from '../src/career/failure-recovery';
import { buildReferralHints } from '../src/career/referral';
import { hiringSeasons } from '../src/career/calendar';
import { pacingPlan, ruleAccepts } from '../src/career/auto-rules';
import { assessScamRisk } from '../src/matching/scam';
import { scoreJob } from '../src/matching/scoring';

describe('profile completeness', () => {
  it('is low for an empty profile and tells the next steps', () => {
    const r = profileCompleteness({ fullName: 'A', email: null, phone: null, location: null, currentDesignation: null, experienceYears: null, preferences: null }, { hasResume: false });
    expect(r.level).toBe('LOW');
    expect(r.nextSteps).toHaveLength(3);
    expect(r.nextSteps[0].weight).toBeGreaterThanOrEqual(r.nextSteps[2].weight);
  });
  it('is strong for a full profile', () => {
    const r = profileCompleteness(
      {
        fullName: 'A', email: 'a@b.c', phone: '1', location: 'Pune', currentDesignation: 'x', experienceYears: 0,
        skills: [1, 2, 3, 4, 5], educations: [1], projects: [1], experiences: [],
        preferences: {
          targetRoles: ['SDE'], preferredJobLocations: ['Pune'], preferredEmploymentTypes: ['Full-time'],
          academics: { batchYear: 2026, cgpa: 8 }, search: { minSalary: 300000 }, screening: { willingToRelocate: 'yes', authorizedToWork: 'yes' },
        },
      },
      { hasResume: true },
    );
    expect(r.percent).toBe(100);
  });
});

describe('eligibility', () => {
  const text = 'Freshers of 2025/2026 batch. Minimum 7.0 CGPA, 60% in 10th and 12th. No active backlogs. B.Tech CSE/IT.';
  it('extracts the stated rules', () => {
    const r = extractEligibility(text);
    expect(r.minCgpa).toBe(7);
    expect(r.minPercent).toBe(60);
    expect(r.batchYears).toEqual([2025, 2026]);
    expect(r.noBacklogs).toBe(true);
    expect(r.branches).toEqual(expect.arrayContaining(['CSE', 'IT']));
  });
  it('says eligible only when every stated rule passes', () => {
    const ok = checkEligibility(text, { batchYear: 2026, cgpa: 8, tenthPercent: 80, twelfthPercent: 75, activeBacklogs: 0, branch: 'Computer Science' });
    expect(ok.verdict).toBe('ELIGIBLE');
  });
  it('says not eligible for a lower CGPA', () => {
    expect(checkEligibility(text, { batchYear: 2026, cgpa: 6, tenthPercent: 80, twelfthPercent: 75, activeBacklogs: 0 }).verdict).toBe('NOT_ELIGIBLE');
  });
  it('asks for profile details instead of guessing', () => {
    expect(checkEligibility(text, {}).verdict).toBe('CHECK_MANUALLY');
  });
  it('is unknown when the posting states nothing', () => {
    expect(checkEligibility('Great team, build things.', { cgpa: 8 }).verdict).toBe('UNKNOWN');
  });
});

describe('company type', () => {
  it('classifies known names', () => {
    expect(classifyCompanyType('Tata Consultancy Services')).toBe('SERVICE');
    expect(classifyCompanyType('Razorpay')).toBe('PRODUCT');
    expect(classifyCompanyType('ISRO')).toBe('GOVT');
    expect(classifyCompanyType('Tiny Co', 'We are an early-stage startup')).toBe('STARTUP');
    expect(classifyCompanyType('Mystery Ltd')).toBeNull();
  });
});

describe('scam filter', () => {
  it('flags fee + whatsapp postings as high risk and removes them from picks', () => {
    const text = 'Registration fee of Rs 2000 refundable. Apply only on WhatsApp. 100% job guarantee, no interview.';
    expect(assessScamRisk(text).risk).toBe('HIGH');
    const r = scoreJob({
      candidateSkills: ['React'], candidateExperienceYears: 0, candidateLocation: 'Pune', preferences: null,
      job: { title: 'Data Entry Executive', companyName: 'X', description: text, location: 'Pune', employmentType: null, workMode: null },
    });
    expect(r.excludedReason).toMatch(/scam/i);
  });
  it('leaves normal postings alone', () => {
    expect(assessScamRisk('We are hiring a software engineer. Apply on our careers page.').risk).toBe('NONE');
  });
});

describe('dead link detection', () => {
  it('treats 404 and closed-posting text as dead', () => {
    expect(classifyLink(404, '')).toBe('DEAD');
    expect(classifyLink(200, '<p>Sorry, this job is no longer available</p>')).toBe('DEAD');
    expect(classifyLink(200, '<p>Apply now for Software Engineer</p>')).toBe('OK');
  });
  it('does not call blocked pages dead', () => {
    expect(classifyLink(403, '')).toBe('UNKNOWN');
    expect(classifyLink(503, '')).toBe('UNKNOWN');
  });
});

describe('skill roadmap', () => {
  it('ranks the most-missed skills first, merging aliases', () => {
    const r = buildRoadmap([['Docker', 'AWS'], ['docker'], ['Docker', 'Git'], ['Kubernetes']]);
    expect(r[0].skill.toLowerCase()).toBe('docker');
    expect(r[0].jobsAsking).toBe(3);
    expect(r[0].share).toBe(75);
    expect(r[0].resources.length).toBeGreaterThan(0);
  });
});

describe('interview prep', () => {
  it('builds company-specific and skill-specific questions', () => {
    const r = buildInterviewPrep({ title: 'Python Developer', company: 'Acme', description: 'Required: Python, SQL, Git.', isInternship: false, candidateProjects: ['Chat app'] });
    expect(r.questions.some((q) => q.question.includes('Acme'))).toBe(true);
    expect(r.questions.some((q) => q.category === 'TECHNICAL')).toBe(true);
    expect(r.questions.some((q) => q.question.includes('Chat app'))).toBe(true);
  });
});

describe('insights', () => {
  const now = new Date('2026-12-19');
  const day = (n: number) => new Date(now.getTime() - n * 86_400_000);
  it('computes response rate and follow-ups', () => {
    const apps = [
      ...Array.from({ length: 4 }, (_, i) => ({ status: 'APPLIED', createdAt: day(10 + i), submittedAt: day(10 + i), title: 'SDE', companyName: `C${i}`, jobType: 'FULL_TIME', updatedAt: day(1) })),
      { status: 'INTERVIEW', createdAt: day(3), submittedAt: day(3), title: 'SDE', companyName: 'D', jobType: 'FULL_TIME', updatedAt: day(1) },
    ];
    const r = buildInsights(apps, now);
    expect(r.applied).toBe(1);
    expect(r.responseRate).toBe(20);
    expect(r.needsFollowUp).toHaveLength(4);
    expect(followUpDraft({ candidateName: 'Riya', title: 'SDE', company: 'C0', daysSince: 10 })).toContain('Riya');
  });
});

describe('resume routing', () => {
  const job = { id: 'j1', title: 'Data Analyst', description: 'Required: SQL, Python, Excel, Tableau.' };
  it('prefers a resume already tailored for the job', () => {
    const r = pickBestResume([{ id: 'a', fileName: 'a.pdf', kind: 'ORIGINAL', isDefault: true, skills: ['SQL'] }, { id: 't', fileName: 't.pdf', kind: 'TAILORED', jobId: 'j1', isDefault: false, skills: [] }], job);
    expect(r.resumeId).toBe('t');
  });
  it('picks the resume with the closest skills', () => {
    const r = pickBestResume(
      [
        { id: 'web', fileName: 'web.pdf', kind: 'ORIGINAL', isDefault: true, skills: ['React', 'Node.js'], designation: 'Frontend Developer' },
        { id: 'data', fileName: 'data.pdf', kind: 'ORIGINAL', isDefault: false, skills: ['SQL', 'Python', 'Excel'], designation: 'Data Analyst' },
      ],
      job,
    );
    expect(r.resumeId).toBe('data');
  });
  it('does not use a resume tailored for a different job', () => {
    const r = pickBestResume([{ id: 'o', fileName: 'o.pdf', kind: 'TAILORED', jobId: 'other', isDefault: false, skills: ['SQL', 'Python'] }, { id: 'd', fileName: 'd.pdf', kind: 'ORIGINAL', isDefault: true, skills: [] }], job);
    expect(r.resumeId).toBe('d');
  });
});

describe('failure recovery', () => {
  it('maps errors to actions', () => {
    expect(diagnoseFailure('reCAPTCHA detected').action).toBe('SOLVE_CAPTCHA');
    expect(diagnoseFailure('Timed out waiting for page').action).toBe('RETRY');
    expect(diagnoseFailure('could not find resume upload field').action).toBe('UPLOAD_RESUME');
    expect(diagnoseFailure('404 not found').retryable).toBe(false);
    expect(diagnoseFailure(null, ['noticePeriod']).action).toBe('COMPLETE_PROFILE');
  });
});

describe('referral, calendar, rules', () => {
  it('builds alumni and recruiter searches', () => {
    const r = buildReferralHints({ company: 'Acme', jobTitle: 'SDE', candidateName: 'Riya', college: 'NIT Trichy' });
    expect(r.searches[0].label).toContain('NIT Trichy');
    expect(r.messageTemplate).toContain('Riya');
  });
  it('lists upcoming hiring seasons', () => {
    expect(hiringSeasons(new Date('2026-12-19')).length).toBeGreaterThan(0);
  });
  it('applies rule limits', () => {
    const city = (loc: string | null | undefined, wanted: string[]) => !!loc && wanted.some((w) => loc.toLowerCase().includes(w.toLowerCase()));
    const rule = { minMatchScore: 80, jobTypes: ['INTERNSHIP'], locations: ['pune'], minStipend: 15000, maxPerDay: 5 };
    expect(ruleAccepts(rule, 85, { jobType: 'INTERNSHIP', location: 'Pune', salaryMax: 20000 }, city).ok).toBe(true);
    expect(ruleAccepts(rule, 70, { jobType: 'INTERNSHIP', location: 'Pune' }, city).ok).toBe(false);
    expect(ruleAccepts(rule, 90, { jobType: 'INTERNSHIP', location: 'Pune', salaryMax: 8000 }, city).ok).toBe(false);
    expect(ruleAccepts(rule, 90, { jobType: 'FULL_TIME', location: 'Pune' }, city).ok).toBe(false);
    expect(pacingPlan(3, 0).delayMsMin).toBeGreaterThanOrEqual(45_000);
  });
});

describe('eligibility does not invent rules', () => {
  it('ignores the word "it", unrelated percentages and open branch rules', () => {
    const r = extractEligibility('We build it for you. 80% remote. Degree in Computer Science or a related field.');
    expect(r.branches).toEqual([]);
    expect(r.minPercent).toBeNull();
  });
  it('still reads real branch and marks rules', () => {
    const r = extractEligibility('Eligibility: B.E Mechanical. Minimum 65% marks throughout.');
    expect(r.branches).toEqual(['Mechanical']);
    expect(r.minPercent).toBe(65);
  });
});
