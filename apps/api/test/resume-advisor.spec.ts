import type { ParsedResumeData } from '@applypilot/shared-types';
import { buildResumeChecklist, validateSuggestions } from '../src/resumes/resume-advisor';

const thin: Partial<ParsedResumeData> = {
  skills: ['TypeScript', 'React'],
  experiences: [{ company: 'Acme', designation: 'SDE Intern', description: 'Built REST APIs.' }],
  projects: [{ title: 'JobPilot', description: 'Job tracker', technologies: ['NestJS'] }],
  educations: [],
};

const strong: Partial<ParsedResumeData> = {
  email: 'a@b.com',
  phone: '+91 9800000000',
  githubUrl: 'https://github.com/a',
  summary: 'Backend engineer with two internships building TypeScript services at scale.',
  skills: ['TypeScript', 'React', 'NestJS', 'PostgreSQL', 'Docker', 'Redis', 'AWS', 'Jest'],
  educations: [{ institution: 'IIT', degree: 'BTech' } as never],
  experiences: [
    { company: 'Acme', designation: 'SDE Intern', description: 'Cut p95 latency by 35% across 12 endpoints.' },
    { company: 'Beta', designation: 'Developer', description: 'Served 10000 daily users.' },
  ],
  projects: [
    { title: 'A', description: 'Handles 5k requests/min', technologies: ['Go'] },
    { title: 'B', description: 'Reduced build time by 40%', technologies: ['Docker'] },
  ],
};

describe('resume advisor checklist', () => {
  it('flags thin resumes: <2 projects/experiences, no metrics', () => {
    const c = buildResumeChecklist(thin);
    const bad = c.items.filter((i) => !i.ok).map((i) => i.key);
    expect(bad).toEqual(expect.arrayContaining(['projects_count', 'projects_metrics', 'experience_count', 'skills_count']));
    expect(c.score).toBeLessThan(50);
  });

  it('scores a complete resume 100 and passes all checks', () => {
    const c = buildResumeChecklist(strong);
    expect(c.items.every((i) => i.ok)).toBe(true);
    expect(c.score).toBe(100);
  });

  it('finds JD skills missing from the resume (matches skills and project tech)', () => {
    const c = buildResumeChecklist(strong, 'We need TypeScript, Kubernetes, Docker and Terraform');
    expect(c.missingSkills).toEqual(['Kubernetes', 'Terraform']);
    expect(c.matchedSkills).toEqual(expect.arrayContaining(['TypeScript', 'Docker']));
    expect(c.items.find((i) => i.key === 'jd_skills')?.ok).toBe(false);
  });
});

describe('suggestion validation', () => {
  it('drops bullets for unknown roles, existing skills and malformed items', () => {
    const out = validateSuggestions(
      {
        summarySuggestion: 'Backend dev.',
        skillsToAdd: ['Kubernetes', 'typescript', ''],
        projectIdeas: [{ title: 'Pipeline', whatToBuild: 'ETL', techStack: ['Kafka'], metricsToTrack: ['<N> events/s'] }, { title: '' }, 'junk', {}, {}],
        experienceBullets: [
          { forRole: 'Acme', bullet: 'Built X cutting latency by <X>%' },
          { forRole: 'Google', bullet: 'Invented role' },
        ],
      },
      thin,
    );
    expect(out.skillsToAdd).toEqual(['Kubernetes']);
    expect(out.projectIdeas).toHaveLength(1);
    expect(out.experienceBullets).toEqual([{ forRole: 'Acme', bullet: 'Built X cutting latency by <X>%' }]);
  });

  it('returns empty shape for garbage', () => {
    expect(validateSuggestions('nope', thin)).toEqual({ summarySuggestion: null, skillsToAdd: [], projectIdeas: [], experienceBullets: [] });
  });
});
