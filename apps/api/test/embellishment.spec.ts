import { buildFactBank } from '../src/ai/quality/fact-bank';
import { findEmbellishments, removeInvented, withoutSentences } from '../src/ai/quality/grounding';

const bank = buildFactBank({
  profile: {
    fullName: 'Arjun Rao',
    skills: [{ name: 'Node.js' }, { name: 'PostgreSQL' }, { name: 'Docker' }],
    experiences: [{ company: 'Orbit', designation: 'Software Engineer', description: '- Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.\n- Containerised deployments with Docker.\n- Mentored two interns.' }],
    projects: [{ title: 'LedgerLite', description: 'Expense tracker API with role-based access.', technologies: ['Node.js'] }],
  } as never,
});
const opts = { contextText: 'Northwind builds payments APIs for small shops.', companyNames: ['Northwind'] };

describe('findEmbellishments', () => {
  it.each([
    'I also introduced indexing strategies and batch processing to reduce the amount transferred per cycle.',
    'This improved checkout conversion and reduced support tickets.',
    'I designed the fraud alerts dashboard for the finance department.',
    'I built payments APIs for small shops.',
  ])('flags an invented detail: %s', (s) => expect(findEmbellishments(s, bank, opts)).toEqual([s]));

  it.each([
    'At Orbit I built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.',
    'I containerised our deployments with Docker and mentored two interns.',
    'I built LedgerLite, an expense tracker API with role-based access.',
    'Northwind is building payments APIs for small shops, which is close to the service I built at Orbit.',
    'I would like to help your team ship faster checkout flows.',
    'Would you be open to a short call this week?',
  ])('accepts a supported or forward-looking sentence: %s', (s) => expect(findEmbellishments(s, bank, opts)).toEqual([]));

  it.each([
    ['At Orbit I built the order-sync service in Node.js, cutting sync latency by 40% and improving shop transaction reliability.', 'At Orbit I built the order-sync service in Node.js, cutting sync latency by 40%.'],
    ['I containerised our deployments with Docker, which streamlined releases across environments.', 'I containerised our deployments with Docker.'],
    ['The new service reduced sync latency by 40%, allowing downstream processes to operate more smoothly.', 'The new service reduced sync latency by 40%.'],
  ])('keeps the true part of: %s', (s, kept) => expect(removeInvented(s, bank, opts)).toBe(kept));

  it.each([
    'I built the order-sync service in Node.js and PostgreSQL, which cut sync latency by 40% and matches your payments stack.',
    'I look forward to applying my experience with testing to help your team maintain robust services.',
    'Northwind builds payments APIs for small shops, which is a niche I find genuinely interesting.',
    'I would like to use Docker to simplify releases for the platform group.',
  ])('leaves a true sentence alone: %s', (s) => expect(removeInvented(s, bank, opts)).toBe(s));

  it('removes only the flagged sentence', () => {
    expect(withoutSentences('Real one. Fake one.\n\nLast one.', ['Fake one.'])).toBe('Real one.\n\nLast one.');
  });
});
