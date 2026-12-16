import { cleanField, filterListings, isRelevant, searchWords } from '../../extension/src/background/discovery-filter';

const L = (title: string, snippet = '', company = '', location = '') => ({ title, company, location, url: `https://x/${title}${company}`, snippet });

describe('discovery relevance filter', () => {
  const q = 'React Native intern';

  it.each([
    ['sales role from the RemoteOK front page', L('Enterprise Sales Development Representative', 'Toptal Canada $10k - $50k'), false],
    ['account manager from the front page', L('Account Manager (Commercial Sales)', 'BrowserStack Asia'), false],
    ['exact match', L('React Native Intern', 'Remote'), true],
    ['internship + hyphenated tech in card text', L('Mobile Developer Internship', 'Stack: React-Native, TypeScript'), true],
    ['right tech, wrong level', L('React Native Engineer', 'full-time'), false],
    ['half the tech words', L('React Intern', 'web'), false],
    ['different tech', L('Flutter Developer Intern', 'dart'), false],
  ])('%s', (_name, listing, expected) => {
    expect(isRelevant(listing, q)).toBe(expected);
  });

  it('keeps level words out of board search URLs but still requires them on the listing', () => {
    expect(searchWords(q)).toEqual(['react', 'native']);
    expect(searchWords('Senior Backend Engineer')).toEqual(['backend', 'engineer']);
    expect(isRelevant(L('Backend Engineer'), 'senior backend engineer')).toBe(false);
    expect(isRelevant(L('Senior Backend Engineer'), 'senior backend engineer')).toBe(true);
  });

  it('understands common synonyms', () => {
    expect(isRelevant(L('Front-end Developer'), 'frontend dev')).toBe(true);
    expect(isRelevant(L('Machine Learning Engineer'), 'ml engineer')).toBe(true);
  });

  it('dedupes, applies the location, and never drops a remote or unknown-location job', () => {
    const kept = filterListings(
      [L('Backend Engineer', 'node', 'Acme', 'Berlin'), L('Backend Engineer', 'node', 'Acme', 'Berlin'), L('Backend Engineer', 'node', 'Zed', 'Remote'), L('Backend Engineer', 'node', 'Foo', 'Tokyo'), L('Backend Engineer', 'node', 'Bar', '')],
      'backend engineer',
      'Berlin',
    );
    expect(kept.kept.map((x) => x.company)).toEqual(['Acme', 'Zed', 'Bar']);
    expect(kept.dropped).toBe(1);
  });

  it('cleans salary, emoji and a repeated title out of company fields', () => {
    expect(cleanField('Enterprise Sales Development Representative 🎤 Toptal ca Canada 💰 $10k - $50k', 'Enterprise Sales Development Representative')).toBe('Toptal ca Canada');
    expect(cleanField('x'.repeat(100))).toBe('');
  });
});
