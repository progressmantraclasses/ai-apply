import type { CandidateProfileDto } from '@applypilot/shared-types';
import { buildFactBank, numberTokens, rankFacts, renderFacts } from '../src/ai/quality/fact-bank';
import { checkGrounding, dropUnsupportedSentences } from '../src/ai/quality/grounding';
import { autoClean, checkStyle, openerOf, styleGuide } from '../src/ai/quality/humanizer';
import { parseJsonLoose, runQualityLoop } from '../src/ai/quality/pipeline';
import { canonicalSkill, extractJdKeywords, extractSkills, sameSkill } from '../src/ai/quality/skills';

const profile = {
  id: 'p1',
  userId: 'u1',
  fullName: 'Arjun Rao',
  currentDesignation: 'Backend Engineer',
  experienceYears: 3,
  isDefault: true,
  skills: [{ name: 'Node' }, { name: 'Postgres' }, { name: 'k8s' }],
  experiences: [
    {
      company: 'Orbit',
      designation: 'Software Engineer',
      isCurrent: true,
      description:
        '- Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.\n- Mentored two interns on the platform team.',
    },
    { company: 'Acme Labs', designation: 'Intern', description: 'Wrote Jest tests for a React dashboard used by 300 staff.' },
  ],
  projects: [{ title: 'LedgerLite', description: 'Expense tracker with role-based access.', technologies: ['Go', 'Redis'] }],
  achievements: [{ title: 'Won Smart India Hackathon 2023', description: 'First place in the software edition' }],
  educations: [{ institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'Computer Science' }],
} as unknown as CandidateProfileDto;

const bank = buildFactBank({ profile, resumeText: 'Arjun Rao. Orbit. Acme Labs. IIT Delhi.' });

describe('skills taxonomy', () => {
  it('maps aliases to one canonical skill', () => {
    expect(canonicalSkill('k8s')).toBe('Kubernetes');
    expect(canonicalSkill('postgres')).toBe('PostgreSQL');
    expect(sameSkill('Node', 'Node.js')).toBe(true);
    expect(sameSkill('React', 'Vue')).toBe(false);
  });

  it('finds skills beyond the old 35-word list and handles symbol names', () => {
    const found = extractSkills('We use Snowflake, Salesforce, C++, C#, CI/CD and Figma. Experience with Spring Boot.');
    expect(found).toEqual(expect.arrayContaining(['Snowflake', 'Salesforce', 'C++', 'C#', 'CI/CD', 'Figma', 'Spring Boot']));
  });

  it('does not treat the English word "go" or the letter "c" as skills', () => {
    expect(extractSkills('We go to market fast and love to go further')).not.toContain('Go');
    expect(extractSkills('Languages: Go, Python')).toContain('Go');
    expect(extractSkills('Plan C is our backup')).not.toContain('C');
  });

  it('splits must-have from nice-to-have in a JD', () => {
    const jd = 'Requirements:\n- 3+ years of TypeScript and Node.js\n- PostgreSQL\n\nNice to have:\n- Kafka\n- Terraform';
    const k = extractJdKeywords(jd);
    expect(k.mustHave).toEqual(expect.arrayContaining(['TypeScript', 'Node.js', 'PostgreSQL']));
    expect(k.niceToHave).toEqual(expect.arrayContaining(['Kafka', 'Terraform']));
  });
});

describe('fact bank', () => {
  it('splits bullets into citable facts and keeps metrics', () => {
    const f = bank.facts.find((x) => x.text.includes('40%'));
    expect(f?.type).toBe('experience');
    expect(f?.numbers).toContain('40%');
    expect(f?.skills).toEqual(expect.arrayContaining(['Node.js', 'PostgreSQL']));
    expect(bank.entities.has('orbit')).toBe(true);
  });

  it('ranks the facts that match the job first', () => {
    const top = rankFacts(bank, 'Backend engineer. Node.js, PostgreSQL, APIs, data sync latency.', { limit: 3 });
    expect(top[0].text).toContain('order-sync');
    expect(renderFacts(top)).toContain(`[${top[0].id}]`);
  });

  it('keeps numbers exact (40% is not 4)', () => {
    expect(numberTokens('cut latency by 40% for 1,200 users')).toEqual(expect.arrayContaining(['40%', '1200']));
    expect(bank.numbers.has('4')).toBe(false);
  });
});

describe('grounding v2', () => {
  const ctx = { allowNames: ['Northwind', 'Priya'], contextText: 'Northwind needs 5 years of backend work' };

  it('accepts text built from real facts (alias aware)', () => {
    const r = checkGrounding(
      'At Orbit I built the order-sync service on Postgres and Node, which cut latency by 40%. I also built LedgerLite.',
      bank,
      ctx,
    );
    expect(r.ok).toBe(true);
  });

  it('rejects invented numbers, skills, claims and employers', () => {
    const r = checkGrounding(
      'At Google I led a team of engineers and scaled the system to 2M users using Kafka, improving speed by 85%.',
      bank,
      ctx,
    );
    expect(r.ok).toBe(false);
    const kinds = r.issues.map((i) => i.kind);
    expect(kinds).toEqual(expect.arrayContaining(['number', 'skill', 'entity']));
    expect(r.unsupported.join(' ')).toMatch(/85%|Kafka|Google/);
  });

  it('allows a leadership claim only when the data supports it', () => {
    const lead = checkGrounding('I led a team of two interns on the platform.', bank, ctx);
    // "Mentored two interns" exists, so leadership-class language has support in the data.
    expect(lead.issues.find((i) => i.kind === 'claim')).toBeUndefined();
    const noSupport = buildFactBank({ profile: { ...profile, experiences: [{ company: 'Orbit', designation: 'Dev', description: 'Built APIs for the billing flow.' }] } as never });
    expect(checkGrounding('I led a team of engineers.', noSupport).issues.some((i) => i.kind === 'claim')).toBe(true);
  });

  it('does not match substrings of numbers ("4" vs "40%")', () => {
    expect(checkGrounding('I improved speed by 4%.', bank).ok).toBe(false);
  });

  it('can drop only the unsupported sentences', () => {
    const text = 'At Orbit I built the order-sync service. I also scaled it to 2M users.';
    const report = checkGrounding(text, bank);
    const fixed = dropUnsupportedSentences(text, report);
    expect(fixed.text).toContain('order-sync');
    expect(fixed.text).not.toContain('2M');
    expect(fixed.removed.length).toBe(1);
  });
});

describe('humanizer', () => {
  it('flags clichés and AI tells', () => {
    const r = checkStyle('I hope this email finds you well. I am passionate about leveraging synergy in a fast-paced environment.');
    expect(r.ok).toBe(false);
    expect(r.phrases.length).toBeGreaterThanOrEqual(3);
  });

  it('passes natural writing', () => {
    const r = checkStyle(
      'Hi Priya, I saw the backend role at Northwind. At Orbit I rebuilt order sync on Node and Postgres, and latency fell by 40%. Happy to share my resume if useful. Do you have 15 minutes this week?',
    );
    expect(r.ok).toBe(true);
  });

  it('detects a repeated opener from recent messages and respects user banned phrases', () => {
    const prev = 'I came across your backend opening and wanted to reach out.';
    const now = 'I came across your backend role at Northwind this week.';
    expect(checkStyle(now, { recentMessages: [prev] }).repeatedOpeners.length).toBe(1);
    expect(checkStyle('Sounds like a win-win for both teams.', { bannedPhrases: ['win-win'] }).phrases).toContain('win-win');
    expect(openerOf('Hi Priya,\nI came across your backend opening')).toBe('i came across your');
  });

  it('flags three "I" sentences in a row and cleans typography', () => {
    const r = checkStyle('I built it. I shipped it. I fixed bugs. We then grew.');
    expect(r.structure.join(' ')).toMatch(/start with "I"/);
    expect(autoClean('Hello — world “quoted”')).toBe('Hello, world "quoted"');
  });

  it('puts the candidate sample into the style guide without leaking instructions', () => {
    const g = styleGuide('friendly', { sample: ['Hey Sam, quick note about the role.'], bannedPhrases: ['circle back'] });
    expect(g).toContain('Sample 1');
    expect(g).toContain('circle back');
  });
});

describe('quality loop', () => {
  it('retries with the critique and returns the first clean draft', async () => {
    const seen: Array<string | undefined> = [];
    const out = await runQualityLoop<string>({
      generate: async (critique) => {
        seen.push(critique);
        return critique ? 'good draft' : 'bad draft';
      },
      evaluate: (d) => (d === 'bad draft' ? { hard: ['invented number'], soft: [], critique: 'remove invented number' } : { hard: [], soft: [], critique: '' }),
    });
    expect(out.result).toBe('good draft');
    expect(out.trace).toMatchObject({ attempts: 2, passed: true });
    expect(seen).toEqual([undefined, 'remove invented number']);
  });

  it('returns null when hard issues never clear, and accepts soft-only leftovers', async () => {
    const hard = await runQualityLoop<string>({
      generate: async () => 'x',
      evaluate: () => ({ hard: ['bad'], soft: [], critique: 'fix' }),
      maxAttempts: 2,
    });
    expect(hard.result).toBeNull();
    expect(hard.trace.passed).toBe(false);

    const soft = await runQualityLoop<string>({
      generate: async () => 'x',
      evaluate: () => ({ hard: [], soft: ['style'], critique: 'tweak' }),
      maxAttempts: 2,
    });
    expect(soft.result).toBe('x');
    expect(soft.trace.passed).toBe(true);
  });

  it('parses loosely formatted JSON', () => {
    expect(parseJsonLoose('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonLoose('Sure! Here it is: {"a":2} hope that helps')).toEqual({ a: 2 });
    expect(() => parseJsonLoose('nope')).toThrow();
  });
});
