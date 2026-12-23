import { buildFactBank, rankFacts } from '../src/ai/quality/fact-bank';
import { extractJdKeywords } from '../src/ai/quality/skills';

const RESUME = `Arjun Rao
arjun@example.com | +91 98765 43210
Date of Birth: 1 Jan 2000, Pune, Maharashtra, India
- Built the order-sync service in Node.js and PostgreSQL,
cutting sync latency by 40%
- Designed Figma prototypes for the onboarding flow
Current CTC is 9 LPA and expected salary is 14 LPA`;

describe('facts from an unparsed resume', () => {
  const bank = buildFactBank({ resumeText: RESUME });

  it('uses its evidence lines, joined across wraps, ranked for the job', () => {
    const [top] = rankFacts(bank, 'Backend Engineer, Node.js, PostgreSQL');
    expect(top.text).toBe('Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%');
    expect(bank.skills.has('PostgreSQL')).toBe(true);
  });

  it('never turns contact or personal details into facts', () => {
    expect(bank.facts.map((f) => f.text).join(' ')).not.toMatch(/@|98765|Birth|CTC|LPA/);
  });

  it('prefers parsed data when it exists', () => {
    const parsed = buildFactBank({ resumeText: RESUME, resumeData: { experiences: [{ company: 'Orbit', designation: 'Engineer', description: 'Built the order-sync service in Node.js.' }] } as never });
    expect(parsed.facts.some((f) => f.title === 'Resume')).toBe(false);
  });
});

it('reads "excel in" as a verb and "Excel" as the tool', () => {
  expect(extractJdKeywords('You will excel in teamwork.').all).not.toContain('Excel');
  expect(extractJdKeywords('Advanced Excel in finance.').all.join()).toMatch(/Excel/);
});
