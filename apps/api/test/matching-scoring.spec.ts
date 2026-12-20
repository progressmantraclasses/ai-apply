import { cityClusters, dedupeKey, scoreExperience, scoreFreshness, scoreJob, scoreLocation, scoreRole } from '../src/matching/scoring';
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
