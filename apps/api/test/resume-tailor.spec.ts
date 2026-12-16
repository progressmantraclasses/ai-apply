import type { ParsedResumeData } from '@applypilot/shared-types';
import { mergeTailored } from '../src/resumes/resume-tailor';
import { renderResumePdf, resumeToText, toLatin } from '../src/resumes/resume-render';

const original: ParsedResumeData = {
  fullName: 'Asha Verma',
  email: 'asha@example.com',
  phone: '+91 98000 00000',
  summary: 'Backend developer.',
  skills: ['TypeScript', 'PostgreSQL', 'Docker', 'React'],
  educations: [{ institution: 'IIT Delhi', degree: 'BTech', startDate: '2019-07', endDate: '2023-05' }],
  experiences: [
    { company: 'Acme', designation: 'SDE Intern', startDate: '2022-06', endDate: '2022-08', description: 'Built REST APIs in TypeScript. Cut load time by 35%.' },
    { company: 'Beta', designation: 'Developer', startDate: '2023-06', isCurrent: true, description: 'Maintained Docker pipelines.' },
  ],
  projects: [{ title: 'JobPilot', description: 'Job tracker on PostgreSQL.', technologies: ['PostgreSQL'] }],
};

describe('mergeTailored', () => {
  it('applies grounded rewrites and keeps identity fields fixed', () => {
    const { data, changes, rejected } = mergeTailored(original, {
      summary: 'Backend developer focused on TypeScript and PostgreSQL services.',
      skills: ['PostgreSQL', 'TypeScript', 'Kubernetes'],
      experiences: [
        { company: 'Acme', designation: 'SDE Intern', description: 'Built REST APIs in TypeScript\nCut load time by 35%' },
        { company: 'Hacked Inc', designation: 'CEO', description: 'Invented role' },
      ],
      projects: [{ title: 'JobPilot', description: 'Tracked job applications on PostgreSQL.' }],
    });
    expect(rejected).toEqual([]);
    expect(data.skills).toEqual(['PostgreSQL', 'TypeScript', 'Docker', 'React']); // Kubernetes dropped, order changed
    expect(data.experiences.map((e) => e.company)).toEqual(['Acme', 'Beta']);
    expect(data.experiences[0]).toMatchObject({ startDate: '2022-06', endDate: '2022-08', designation: 'SDE Intern' });
    expect(data.experiences[0].description).toContain('35%');
    expect(data.experiences[1].description).toBe('Maintained Docker pipelines.');
    expect(data.educations).toEqual(original.educations);
    expect(changes.map((c) => c.section)).toEqual(expect.arrayContaining(['summary', 'skills', 'experience', 'project']));
  });

  it('rejects rewrites that add numbers or tech not in the resume', () => {
    const { data, rejected } = mergeTailored(original, {
      summary: 'Backend developer who scaled Kubernetes clusters.',
      experiences: [{ company: 'Acme', designation: 'SDE Intern', description: 'Cut load time by 80% with Kafka.' }],
      projects: [{ title: 'JobPilot', description: 'Used by 5000 users.' }],
    });
    expect(rejected).toEqual(expect.arrayContaining(['summary', 'experience:Acme', 'project:JobPilot']));
    expect(data.summary).toBe('Backend developer.');
    expect(data.experiences[0].description).toBe(original.experiences[0].description);
    expect(data.projects?.[0].description).toBe('Job tracker on PostgreSQL.');
  });

  it('returns the original untouched for garbage output', () => {
    const { data, changes } = mergeTailored(original, 'garbage');
    expect(data).toEqual(original);
    expect(changes).toEqual([]);
  });
});

describe('resume PDF renderer', () => {
  it('produces a structurally valid PDF with selectable text', () => {
    const buf = renderResumePdf(original);
    const s = buf.toString('latin1');
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('(Asha Verma)');
    expect(s).toContain('EXPERIENCE');
    // every xref offset must point at "<n> 0 obj"
    const xrefAt = Number(s.match(/startxref\n(\d+)/)![1]);
    expect(s.slice(xrefAt, xrefAt + 4)).toBe('xref');
    const offsets = [...s.slice(xrefAt).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    expect(offsets.length).toBeGreaterThan(5);
    offsets.forEach((off, i) => expect(s.startsWith(`${i + 1} 0 obj`, off)).toBe(true));
  });

  it('paginates long content and escapes parentheses / unicode', () => {
    const long: ParsedResumeData = {
      ...original,
      fullName: 'Zoë (Test) \\ Ünï',
      experiences: Array.from({ length: 25 }, (_, i) => ({
        company: `Co${i}`,
        designation: 'Engineer',
        description: 'Built things (many) with care. '.repeat(12),
      })),
    };
    const s = renderResumePdf(long).toString('latin1');
    expect(s.match(/\/Type \/Page /g)!.length).toBeGreaterThan(1);
    // Latin-1 accents are kept as WinAnsi octal escapes (ë = \353, Ü = \334, ï = \357), not degraded to "?".
    expect(s).toContain('Zo\\353 \\(Test\\) \\\\ \\334n\\357');
    expect(toLatin('a–b “q”')).toBe('a-b "q"');
  });

  it('keeps content as literal, selectable text operators', () => {
    const s = renderResumePdf(original).toString('latin1');
    expect(s).toContain('(Built REST APIs in TypeScript. Cut load time by 35%.)');
    expect(s).toContain('(TypeScript, PostgreSQL, Docker, React)');
    expect(s).toContain('(SDE Intern, Acme)');
  });

  it('renders plain text for parsedText', () => {
    const t = resumeToText(original);
    expect(t).toContain('SKILLS');
    expect(t).toContain('- Maintained Docker pipelines.');
  });
});
