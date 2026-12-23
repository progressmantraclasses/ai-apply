import { extractJdKeywords } from '../src/ai/quality/skills';
import { jobLevelData } from '../src/jobs/job-filter';
import { resolveDesignation, resolveExperienceYears, resolveSkills } from '../src/matching/candidate';
import { extractJdSkills } from '../src/matching/jd-skills';
import { assessScamRisk } from '../src/matching/scam';
import { type CandidateInput, cityClusters, dedupeKey, jobFeatures, prepareCandidate, scoreExperience, scoreFreshness, scoreJob, scoreLocation, scorePrepared, scoreRole, scoreSalary } from '../src/matching/scoring';
import { tasteAdjustment } from '../src/matching/matching.module';

const baseJob = {
  title: 'Software Engineer',
  companyName: 'Acme',
  description: 'We need React, Node.js and PostgreSQL skills. '.repeat(10),
  location: 'Bengaluru',
  employmentType: 'Full-time',
  workMode: null,
  createdAt: new Date(),
  postedAt: new Date(),
};

describe('role matching', () => {
  it('treats SDE, Software Developer and Software Engineer as the same family', () => {
    expect(scoreRole({ jobTitle: 'Software Developer', targetRoles: ['SDE'] }).score).toBeGreaterThanOrEqual(72);
    expect(scoreRole({ jobTitle: 'Graduate Engineer Trainee', targetRoles: ['Software Engineer'] }).score).toBeGreaterThanOrEqual(72);
  });
  it('scores a different field low', () => {
    expect(scoreRole({ jobTitle: 'HR Executive', targetRoles: ['Data Analyst'] }).score).toBeLessThan(30);
  });
  it('is neutral when no target role is set', () => {
    const r = scoreRole({ jobTitle: 'Anything', targetRoles: [] });
    expect(r.known).toBe(false);
  });
});

describe('location matching', () => {
  it('knows Bengaluru = Bangalore and Gurgaon = Gurugram', () => {
    expect(cityClusters('Bangalore, India')).toEqual(['bengaluru']);
    expect(cityClusters('Gurgaon')).toEqual(cityClusters('Gurugram'));
  });
  it('gives full score for the same city under another spelling', () => {
    const r = scoreLocation({ candidateLocation: 'Bangalore', preferences: null, jobLocation: 'Bengaluru, Karnataka', jobWorkMode: null });
    expect(r.score).toBeGreaterThanOrEqual(92);
  });
  it('scores Noida for a Delhi candidate as same area', () => {
    const r = scoreLocation({ candidateLocation: 'Delhi', preferences: null, jobLocation: 'Noida', jobWorkMode: null });
    expect(r.score).toBeGreaterThanOrEqual(92);
  });
  it('penalises another city unless the user will relocate', () => {
    const far = scoreLocation({ candidateLocation: 'Pune', preferences: null, jobLocation: 'Chennai', jobWorkMode: null });
    const relocate = scoreLocation({ candidateLocation: 'Pune', preferences: { screening: { willingToRelocate: 'yes' } }, jobLocation: 'Chennai', jobWorkMode: null });
    expect(far.score).toBeLessThan(40);
    expect(relocate.score).toBeGreaterThan(far.score);
  });
  it('hard-excludes other cities when only preferred locations is on', () => {
    const r = scoreLocation({ candidateLocation: 'Pune', preferences: { search: { onlyPreferredLocations: true } }, jobLocation: 'Chennai', jobWorkMode: null });
    expect(r.hardMismatch).toBe(true);
  });
});

describe('experience / level', () => {
  it('uses stored level columns, not the first number in the text', () => {
    const r = scoreExperience({
      candidateYears: 0,
      jobDescription: 'Our company has 10 years of history. Freshers welcome.',
      level: { minExperience: 0, careerLevel: 'FRESHER', fresherFriendly: true },
    });
    expect(r.score).toBe(100);
  });
  it('marks an experienced candidate on an intern role as a poor fit', () => {
    const r = scoreExperience({ candidateYears: 4, jobDescription: '', level: { careerLevel: 'INTERN', fresherFriendly: true, minExperience: 0 } });
    expect(r.score).toBeLessThanOrEqual(35);
  });
  it('penalises a fresher on a senior role', () => {
    const r = scoreExperience({ candidateYears: 0, jobDescription: '', level: { careerLevel: 'SENIOR', minExperience: 8 } });
    expect(r.score).toBeLessThan(25);
  });
  it('does not invent a perfect score when the job is silent', () => {
    expect(scoreExperience({ candidateYears: 2, jobDescription: 'Great team.' }).score).toBeLessThan(80);
  });
});

describe('freshness', () => {
  it('ranks newer jobs higher', () => {
    const now = new Date('2026-12-19');
    expect(scoreFreshness(new Date('2026-12-18'), null, now).score).toBeGreaterThan(scoreFreshness(new Date('2026-10-01'), null, now).score);
  });
});

describe('scoreJob', () => {
  const candidate = {
    candidateSkills: ['React', 'Node.js', 'PostgreSQL'],
    candidateExperienceYears: 1,
    candidateLocation: 'Bangalore',
    preferences: { targetRoles: ['Software Engineer'] },
  };

  it('puts a role + skills + city match well above a wrong-field job', () => {
    const good = scoreJob({ ...candidate, job: baseJob });
    const bad = scoreJob({ ...candidate, job: { ...baseJob, title: 'HR Executive', description: 'Recruit and onboard people across the company. '.repeat(10), location: 'Chennai' } });
    expect(good.matchScore).toBeGreaterThan(70);
    expect(bad.matchScore).toBeLessThan(55);
  });

  it('caps a job that misses most must-have skills', () => {
    const r = scoreJob({
      ...candidate,
      candidateSkills: ['React'],
      job: { ...baseJob, description: 'Required: Java, Spring, Kubernetes, Docker, AWS and Terraform experience. '.repeat(4) },
    });
    expect(r.matchScore).toBeLessThanOrEqual(55);
  });

  it('excludes a job with a dealbreaker keyword', () => {
    const r = scoreJob({
      ...candidate,
      preferences: { targetRoles: ['Software Engineer'], search: { excludeKeywords: ['night shift'] } },
      job: { ...baseJob, description: `${baseJob.description} This role is night shift only.` },
    });
    expect(r.excludedReason).toMatch(/night shift/);
    expect(r.matchScore).toBe(0);
  });

  it('excludes unpaid internships when asked', () => {
    const r = scoreJob({
      ...candidate,
      preferences: { search: { paidInternshipsOnly: true } },
      job: { ...baseJob, title: 'Software Intern', jobType: 'INTERNSHIP', careerLevel: 'INTERN', salaryMin: 0, salaryMax: 0 },
    });
    expect(r.excludedReason).toBe('Unpaid internship');
  });

  it('reports low confidence on a thin description', () => {
    const r = scoreJob({ ...candidate, job: { ...baseJob, description: 'Great job.' } });
    expect(r.confidence).toBe('LOW');
  });

  it('gives human readable reasons', () => {
    const r = scoreJob({ ...candidate, job: baseJob });
    expect(r.reasons.some((x) => x.text.startsWith('Skills you have'))).toBe(true);
  });
});

describe('dedupe and taste', () => {
  it('treats the same posting from two sources as one', () => {
    expect(dedupeKey({ companyName: 'Acme Ltd.', title: 'Software Engineer', location: 'Bangalore' })).toBe(
      dedupeKey({ companyName: 'acme ltd', title: 'Software  Engineer', location: 'Bengaluru' }),
    );
  });
  it('nudges down companies the user disliked', () => {
    const taste = { likedCompanies: new Set<string>(), dislikedCompanies: new Set(['acme']), likedFamilies: new Set<string>(), dislikedFamilies: new Set<string>() };
    expect(tasteAdjustment(taste, { companyName: 'Acme', title: 'Engineer' })).toBeLessThan(0);
  });
});

describe('ranking for different kinds of candidates', () => {
  const day = 86_400_000;
  const mk = (title: string, location: string, description: string, over: Record<string, unknown> = {}) => {
    const base = { title, location, companyName: `${title} Co`, employmentType: 'FULL_TIME', workMode: null, postedAt: new Date(Date.now() - 2 * day), createdAt: new Date(), description: `${description} ${'We offer a supportive team, clear goals and regular feedback for everyone who joins. '.repeat(4)}`, ...over };
    return { ...base, ...jobLevelData(base) };
  };
  const jobs = [
    mk('Graduate Engineer Trainee', 'Pune, Maharashtra', 'Freshers welcome, 0-1 years experience. Python, SQL, Git.'),
    mk('Senior Software Engineer', 'Pune, Maharashtra', 'Python, SQL, Git. 6+ years of experience required.'),
    mk('Backend Developer', 'Bengaluru', '2-4 years of experience. Required: Node.js, PostgreSQL, Docker, Redis.'),
    mk('Backend Engineer', 'Remote - United States', '3+ years experience with Node.js, PostgreSQL, Docker.', { workMode: 'Remote' }),
    mk('Data Analyst', 'Hyderabad', '1-3 years experience. SQL, Excel, Power BI and Tableau.'),
    mk('Accountant', 'Mumbai, Maharashtra', '2-4 years experience. Tally, GST filing, accounts payable and TDS returns.'),
    mk('HR Executive', 'Pune', '1-3 years experience in recruitment, onboarding and payroll. Communication skills.'),
    mk('Staff Engineer', 'Bengaluru', '10+ years experience. System design, Kubernetes, AWS, Node.js.'),
    mk('Junior Web Developer', 'Bengaluru', '0-2 years of experience. JavaScript, React, HTML, CSS, Node.js.'),
  ];
  const rank = (c: Partial<CandidateInput>) => {
    const candidate = prepareCandidate({ candidateSkills: [], candidateExperienceYears: null, candidateLocation: null, preferences: null, ...c });
    return jobs.map((job) => ({ title: job.title, ...scorePrepared(candidate, job, jobFeatures(job)) })).sort((a, b) => b.matchScore - a.matchScore);
  };
  const scoreOf = (r: ReturnType<typeof rank>, title: string) => r.find((x) => x.title === title)!;

  it('fresher: entry-level first, senior roles low even with every skill and the same city', () => {
    const r = rank({ candidateSkills: ['Python', 'MySQL', 'Git'], candidateExperienceYears: 0, candidateLocation: 'Pune, Maharashtra', candidateDesignation: 'Student' });
    expect(r[0].title).toBe('Graduate Engineer Trainee');
    expect(r[0].matchScore).toBeGreaterThanOrEqual(80);
    expect(scoreOf(r, 'Senior Software Engineer').matchScore).toBeLessThanOrEqual(40);
    expect(scoreOf(r, 'Staff Engineer').matchScore).toBeLessThanOrEqual(40);
    expect(scoreOf(r, 'HR Executive').matchScore).toBeLessThan(r[0].matchScore - 15);
  });

  it('backend, 3 years: aliases count and a US-only remote role does not beat a local one', () => {
    const r = rank({ candidateSkills: ['NodeJS', 'Postgres', 'Docker', 'Redis'], candidateExperienceYears: 3, candidateLocation: 'Bangalore', candidateDesignation: 'Backend Developer', preferences: { preferredEmploymentTypes: ['Full-time'] } });
    expect(r[0].title).toBe('Backend Developer');
    expect(r[0].missingSkills).toEqual([]);
    expect(r[0].scoreBreakdown.employmentPreferenceScore).toBe(100);
    expect(scoreOf(r, 'Backend Engineer').matchScore).toBeLessThanOrEqual(55);
  });

  it('data analyst: "MS Excel" is Excel and MySQL covers SQL', () => {
    const r = rank({ candidateSkills: ['MS Excel', 'MySQL', 'PowerBI'], candidateExperienceYears: 2, candidateLocation: 'Hyderabad', candidateDesignation: 'Data Analyst' });
    expect(r[0].title).toBe('Data Analyst');
    expect(r[0].matchedSkills).toEqual(expect.arrayContaining(['Excel', 'SQL', 'Power BI']));
    expect(r[0].missingSkills).toEqual(['Tableau']);
  });

  it('accountant: skills outside the tech list are matched and shown', () => {
    const r = rank({ candidateSkills: ['Tally', 'GST', 'TDS', 'Accounts Payable'], candidateExperienceYears: 3, candidateLocation: 'Mumbai, Maharashtra', candidateDesignation: 'Accountant' });
    expect(r[0].title).toBe('Accountant');
    expect(r[0].matchedSkills).toEqual(expect.arrayContaining(['Tally', 'GST', 'TDS']));
    expect(r[0].matchScore).toBeGreaterThanOrEqual(85);
  });

  it('senior: senior role first, junior roles marked overqualified', () => {
    const r = rank({ candidateSkills: ['Node.js', 'AWS', 'Kubernetes', 'System Design', 'React'], candidateExperienceYears: 11, candidateLocation: 'Bengaluru', candidateDesignation: 'Staff Engineer' });
    expect(r[0].title).toBe('Staff Engineer');
    expect(scoreOf(r, 'Junior Web Developer').matchScore).toBeLessThanOrEqual(60);
  });

  it('applies batch and CGPA rules only when the candidate gave their marks', () => {
    const job = mk('Software Engineer', 'Pune', 'Python and SQL. Only 2025 batch, minimum 8 CGPA.');
    const input = { candidateSkills: ['Python', 'SQL'], candidateExperienceYears: 0, candidateLocation: 'Pune' };
    const unknown = scoreJob({ ...input, preferences: {}, job });
    const failing = scoreJob({ ...input, preferences: { academics: { batchYear: 2026, cgpa: 7 } }, job });
    expect(unknown.matchScore).toBeGreaterThan(60);
    expect(failing.matchScore).toBeLessThanOrEqual(40);
    expect(failing.reasons.some((x) => x.text.startsWith('Not eligible'))).toBe(true);
  });
});

describe('explanations stay true', () => {
  it('does not read ordinary English as a required skill', () => {
    const s = extractJdSkills('Backend Developer', 'You excel in teams and react to change. Our operations span five countries. Required: Python.', ['software']);
    expect([...s.must, ...s.nice]).toEqual(['Python']);
    expect(extractJdSkills('Analyst', 'Excel in all its forms, and Tableau.', ['data']).must).toEqual(expect.arrayContaining(['Excel', 'Tableau']));
  });
  it('agrees with the shared JD parser on a normal posting', () => {
    const jd = 'Requirements:\n- React, TypeScript, Node.js and PostgreSQL\n- Docker, Kubernetes\nNice to have:\n- GraphQL, Terraform\n';
    const fast = extractJdSkills('Full Stack Engineer', jd, ['software']);
    const full = extractJdKeywords(`Full Stack Engineer\n${jd}`);
    expect([...fast.must].sort()).toEqual([...full.mustHave].sort());
    expect([...fast.nice].sort()).toEqual([...full.niceToHave].sort());
  });
  it('does not treat two cities in one state as the same place', () => {
    const r = scoreLocation({ candidateLocation: 'Pune, Maharashtra', preferences: null, jobLocation: 'Mumbai, Maharashtra', jobWorkMode: null });
    expect(r.score).toBeLessThan(40);
    expect(scoreLocation({ candidateLocation: 'Pune', preferences: null, jobLocation: 'India', jobWorkMode: null }).score).toBeGreaterThan(60);
  });
  it('matches excluded words and companies as whole words', () => {
    const job = { ...baseJob, companyName: 'Motorola' };
    const input = { candidateSkills: ['React'], candidateExperienceYears: 1, candidateLocation: 'Bangalore', job };
    expect(scoreJob({ ...input, preferences: { search: { excludeCompanies: ['Ola'], excludeKeywords: ['post'] } } }).excludedReason).toBeNull();
    expect(scoreJob({ ...input, preferences: { search: { excludeCompanies: ['motorola'] } } }).excludedReason).toMatch(/Motorola/);
  });
  it('keeps a job that warns about fee scams and does not call International Sales an internship', () => {
    expect(assessScamRisk('We never ask candidates for a registration fee.').risk).toBe('NONE');
    expect(assessScamRisk('Pay a registration fee of Rs 500.').risk).toBe('HIGH');
    expect(jobFeatures({ ...baseJob, title: 'International Sales Manager' }).isInternship).toBe(false);
  });
  it('does not compare pay in different currencies', () => {
    const preferences = { search: { minSalary: 800_000 } };
    expect(scoreSalary({ preferences, salaryMin: 120_000, salaryMax: 150_000, isInternship: false, currency: 'USD' }).note).toBeNull();
    expect(scoreSalary({ preferences, salaryMin: 300_000, isInternship: false, currency: 'INR' }).note).toMatch(/below/);
  });
});

describe('candidate facts from profile and resume', () => {
  const now = new Date('2026-12-19');
  const profile = { skills: [{ name: 'Python' }], experienceYears: null };
  it('works out experience when the profile leaves it blank', () => {
    expect(resolveExperienceYears({ ...profile, experienceYears: 4 }, { experienceYears: 1 }, now)).toBe(4);
    expect(resolveExperienceYears(profile, { experienceYears: 2 }, now)).toBe(2);
    expect(resolveExperienceYears({ ...profile, experiences: [{ designation: 'Developer', startDate: 'Dec 2023', isCurrent: true }, { designation: 'Consultant', startDate: 'Jan 2024', endDate: 'Dec 2024' }] }, null, now)).toBe(3);
    expect(resolveExperienceYears({ ...profile, experiences: [{ designation: 'Software Intern', startDate: 'Jan 2026', endDate: 'Jun 2026' }] }, null, now)).toBe(0);
    expect(resolveExperienceYears({ ...profile, educations: [{ endDate: '2026' }] }, null, now)).toBe(0);
    expect(resolveExperienceYears({ ...profile, educations: [{ endDate: '2012' }] }, null, now)).toBeNull();
  });
  it('adds skills shown in projects and jobs, without duplicates', () => {
    const s = resolveSkills({ ...profile, projects: [{ technologies: ['React'], description: 'Built with Docker' }] }, { skills: ['python', 'Tally'] });
    expect(s).toEqual(['Python', 'Tally', 'React', 'Docker']);
  });
  it('ignores "Student" and uses the last real job title', () => {
    expect(resolveDesignation({ ...profile, currentDesignation: 'Student', experiences: [{ designation: 'Data Analyst Intern' }] })).toBe('Data Analyst Intern');
    expect(resolveDesignation({ ...profile, currentDesignation: 'B.Tech Student' })).toBeNull();
  });
});
