import JSZip from 'jszip';
import type { CandidateProfileDto, ParsedResumeData } from '@applypilot/shared-types';
import { MockAIProvider } from '../src/ai/ai-provider';
import { scoreAts } from '../src/resumes/ats-score';
import { pdfPageCount, renderResumeDocx, renderResumePdf, resumeToText } from '../src/resumes/resume-render';
import { mergeTailored, tailorResume } from '../src/resumes/resume-tailor';

const original: ParsedResumeData = {
  fullName: 'Arjun Rao',
  email: 'arjun@example.com',
  phone: '+91 98765 43210',
  location: 'Delhi',
  currentDesignation: 'Backend Engineer',
  summary: 'Backend engineer with three years of experience building APIs.',
  skills: ['Node', 'postgres', 'Docker', 'Jest', 'React', 'Git'],
  educations: [{ institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'Computer Science', startDate: '2018', endDate: '2022' }],
  experiences: [
    {
      company: 'Orbit',
      designation: 'Software Engineer',
      startDate: '2022-07',
      isCurrent: true,
      description:
        'Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.\nWrote Jest tests for the billing module.\nWorked on deployment with Docker.',
    },
  ],
  projects: [
    { title: 'Portfolio Site', technologies: ['React'], description: 'Personal website built with React.' },
    { title: 'LedgerLite', technologies: ['Node.js', 'PostgreSQL'], description: 'Expense tracker API with role-based access using PostgreSQL.' },
  ],
};

const job = {
  title: 'Backend Engineer',
  company: 'Northwind',
  description:
    'Northwind builds payments APIs.\nRequirements:\n- 3+ years of Node.js and PostgreSQL\n- Docker\n- REST APIs\n\nNice to have:\n- Kafka',
};

describe('ATS score v2', () => {
  it('explains every point and reports keyword gaps', () => {
    const r = scoreAts(original, job.description, job.title);
    expect(r.score).toBeGreaterThan(40);
    expect(r.breakdown.map((b) => b.key)).toEqual(['keywords', 'title', 'sections', 'format', 'content']);
    expect(r.keywords.mustHaveMatched).toEqual(expect.arrayContaining(['Node.js', 'PostgreSQL', 'Docker']));
    expect(r.keywords.mustHaveMissing).toContain('REST APIs');
    expect(r.keywords.niceMissing).toContain('Kafka');
    expect(r.tips.join(' ')).toMatch(/REST APIs/);
  });

  it('scores a strong resume above a thin one, and works without a JD', () => {
    const thin = { fullName: 'X', skills: [], experiences: [], educations: [] } as ParsedResumeData;
    expect(scoreAts(original, job.description, job.title).score).toBeGreaterThan(scoreAts(thin, job.description, job.title).score + 20);
    const noJd = scoreAts(original);
    expect(noJd.hasJd).toBe(false);
    expect(noJd.breakdown.find((b) => b.key === 'keywords')?.max).toBe(0);
  });
});

describe('tailoring v2', () => {
  const rewrite = {
    summary: 'Backend engineer with three years of experience building Node.js and PostgreSQL APIs, including an order-sync service that cut latency by 40%.',
    skills: ['Node', 'postgres', 'Docker', 'Jest', 'React', 'Git'],
    experiences: [
      {
        company: 'Orbit',
        designation: 'Software Engineer',
        description:
          'Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%\nWrote Jest tests covering the billing module\nContainerised deployments with Docker',
      },
    ],
    projects: [{ title: 'LedgerLite', description: 'Built an expense tracker API on PostgreSQL with role-based access.' }],
  };

  it('accepts grounded rewrites, respells skills to the JD wording and puts relevant skills/projects first', () => {
    const r = mergeTailored(original, rewrite, { job });
    expect(r.rejected).toEqual([]);
    expect(r.data.skills.slice(0, 3)).toEqual(expect.arrayContaining(['Node.js', 'PostgreSQL', 'Docker']));
    expect(r.data.skills).not.toContain('Node');
    expect(r.data.projects?.[0].title).toBe('LedgerLite');
    expect(r.data.experiences[0].description).toContain('Containerised');
    expect(r.changes.map((c) => c.section)).toEqual(expect.arrayContaining(['summary', 'skills', 'experience', 'project', 'projects-order']));
  });

  it('rejects invented numbers, tools, leadership and unknown employers', () => {
    const bad = {
      summary: 'Backend engineer who led a team of 8 engineers at Google using Kafka.',
      experiences: [{ company: 'Orbit', designation: 'Software Engineer', description: 'Built order sync that handled 2M requests and cut latency by 85%\nDeployed on Kubernetes' }],
      projects: [],
    };
    const r = mergeTailored(original, bad, { job });
    expect(r.rejected).toEqual(expect.arrayContaining(['summary', 'experience:Orbit']));
    expect(r.data.summary).toBe(original.summary);
    expect(r.data.experiences[0].description).toBe(original.experiences[0].description);
  });

  it('replaces corporate buzzwords with plain words', () => {
    const r = mergeTailored(original, { experiences: [{ company: 'Orbit', designation: 'Software Engineer', description: 'Leveraged Node.js and PostgreSQL to build order sync, cutting sync latency by 40%' }] }, { job });
    expect(r.data.experiences[0].description).toMatch(/^Used Node\.js/);
  });

  it('adds only real certifications and achievements from the profile, never invented ones', () => {
    const profile = {
      certifications: [{ name: 'AWS Certified Developer', issuer: 'Amazon' }],
      achievements: [{ title: 'Won Smart India Hackathon', description: 'First place' }],
    } as unknown as CandidateProfileDto;
    const r = mergeTailored(original, {}, { job, profile });
    expect(r.data.certifications).toEqual(['AWS Certified Developer - Amazon']);
    expect(r.data.achievements?.[0]).toContain('Smart India Hackathon');
  });

  it('retries once when a rewrite is rejected, and reports ATS before/after', async () => {
    let call = 0;
    const provider = Object.assign(new MockAIProvider(), {
      providerName: 'fake',
      modelName: 'fake-1',
      isConfigured: () => true,
      generateJson: async () => {
        call++;
        return { provider: 'fake', model: 'fake-1', data: call === 1 ? { summary: 'Led a team of 12 at Google on Kafka.' } : rewrite };
      },
    });
    const out = await tailorResume(provider, original, job);
    expect(call).toBe(2);
    expect(out.rejected).toEqual([]);
    expect(out.attempts).toBe(2);
    expect(out.ats!.after.score).toBeGreaterThanOrEqual(out.ats!.before.score);
  });
});

describe('render v2', () => {
  it('keeps Latin accents, supports 3 templates and trims to fit a page', () => {
    const accented = renderResumePdf({ ...original, fullName: 'José Müller' }).toString('latin1');
    expect(accented).toContain('Jos\\351 M\\374ller');
    const many = {
      ...original,
      experiences: Array.from({ length: 6 }, (_, i) => ({
        company: `Co${i}`,
        designation: 'Engineer',
        startDate: '2020',
        description: Array.from({ length: 6 }, (_, j) => `Built feature ${j} for service ${i} using Node.js and PostgreSQL with care`).join('\n'),
      })),
    };
    const free = renderResumePdf(many, { template: 'classic' });
    const fitted = renderResumePdf(many, { template: 'classic', maxPages: 1 });
    expect(pdfPageCount(fitted)).toBeLessThanOrEqual(pdfPageCount(free));
    expect(pdfPageCount(fitted)).toBe(1);
    for (const t of ['classic', 'compact', 'modern'] as const) expect(renderResumePdf(original, { template: t }).subarray(0, 5).toString()).toBe('%PDF-');
    // input is not mutated by trimming
    expect(many.experiences[0].description.split('\n').length).toBe(6);
  });

  it('exports a valid DOCX that keeps unicode text and the same sections', async () => {
    const buf = await renderResumeDocx({ ...original, fullName: 'अर्जुन राव', certifications: ['AWS Developer'], achievements: ['Hackathon winner'] });
    const zip = await JSZip.loadAsync(buf);
    expect(Object.keys(zip.files)).toEqual(expect.arrayContaining(['[Content_Types].xml', 'word/document.xml', '_rels/.rels']));
    const doc = await zip.file('word/document.xml')!.async('string');
    expect(doc).toContain('अर्जुन राव');
    expect(doc).toContain('EXPERIENCE');
    expect(doc).toContain('CERTIFICATIONS');
    expect(doc).not.toMatch(/<w:t[^>]*>[^<]*&(?!amp;|lt;|gt;|quot;)/);
    expect(resumeToText({ ...original, certifications: ['AWS Developer'] })).toContain('CERTIFICATIONS');
  });
});
