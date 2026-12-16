import type { CandidateProfileDto, FormField } from '@applypilot/shared-types';
import { MockAIProvider } from '../src/ai/ai-provider';
import { findSimilar, normalizeQuestion, similarity } from '../src/ai/quality/answer-bank';
import { answerQuestion, classifyQuestion, pickYesNo, resolveStructured, validateOption } from '../src/ai/quality/answer-engine';
import { buildFactBank } from '../src/ai/quality/fact-bank';
import { mapFormFields } from '../src/ai/quality/form-fill';

const profile = {
  id: 'p1',
  userId: 'u1',
  fullName: 'Arjun Rao',
  currentDesignation: 'Backend Engineer',
  experienceYears: 3,
  expectedSalary: '18 LPA',
  noticePeriod: '30 days',
  isDefault: true,
  skills: [{ name: 'Node.js' }, { name: 'PostgreSQL' }],
  experiences: [
    {
      company: 'Orbit',
      designation: 'Software Engineer',
      isCurrent: true,
      description: '- Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.',
    },
  ],
  projects: [{ title: 'LedgerLite', description: 'Expense tracker with role-based access.', technologies: ['Redis'] }],
  educations: [{ institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'Computer Science' }],
  preferences: {
    screening: { requiresSponsorship: 'no', authorizedToWork: 'yes', willingToRelocate: 'yes', salaryCurrency: 'INR', salaryMin: 1800000, salaryMax: 2200000 },
    writing: { voice: 'friendly' },
  },
} as unknown as CandidateProfileDto;

const bank = buildFactBank({ profile });
const job = { title: 'Backend Engineer', company: 'Northwind', description: 'Northwind builds payments APIs. You will work on Node.js and PostgreSQL services.' };

function fakeProvider(reply: (prompt: string, call: number) => unknown): MockAIProvider & { calls: string[] } {
  const calls: string[] = [];
  const p = new MockAIProvider() as MockAIProvider & { calls: string[] };
  Object.assign(p, {
    providerName: 'fake',
    modelName: 'fake-1',
    calls,
    isConfigured: () => true,
    generateJson: async (params: { prompt: string }) => {
      calls.push(params.prompt);
      return { provider: 'fake', model: 'fake-1', data: reply(params.prompt, calls.length) };
    },
  });
  return p;
}

describe('classifyQuestion', () => {
  it.each([
    ['Will you now or in the future require sponsorship?', 'select', ['Yes', 'No'], 'yes_no'],
    ['Why do you want to work at Northwind?', 'textarea', [], 'motivation'],
    ['Tell us about a time you handled a conflict', 'textarea', [], 'behavioral'],
    ['What is your expected salary?', 'text', [], 'logistics'],
    ['How many years of experience do you have with Node.js?', 'text', [], 'numeric'],
    ['What are your greatest strengths?', 'textarea', [], 'strengths'],
    ['Gender', 'select', ['Male', 'Female', 'Prefer not to say'], 'eeo'],
    ['Email', 'text', [], 'identity'],
    ['Upload your resume', 'file', [], 'file'],
    ['Anything else you want us to know?', 'textarea', [], 'open_ended'],
  ])('%s -> %s', (label, fieldType, options, expected) => {
    expect(classifyQuestion({ label, fieldType, options })).toBe(expected);
  });
});

describe('structured screening answers', () => {
  it('answers sponsorship / authorization / relocation from structured fields as an exact option', () => {
    const opts = ['Yes, I will require sponsorship', 'No, I will not require sponsorship'];
    const r = resolveStructured('yes_no', { label: 'Will you require visa sponsorship?', options: opts }, profile);
    expect(r?.answer).toBe('No, I will not require sponsorship');
    expect(resolveStructured('yes_no', { label: 'Are you legally authorized to work in India?', options: ['Yes', 'No'] }, profile)?.answer).toBe('Yes');
    expect(resolveStructured('yes_no', { label: 'Are you willing to relocate?' }, profile)?.answer).toBe('Yes');
  });

  it('never guesses missing data', () => {
    const bare = { ...profile, preferences: {} } as CandidateProfileDto;
    const r = resolveStructured('yes_no', { label: 'Do you require sponsorship?', options: ['Yes', 'No'] }, bare);
    expect(r).toMatchObject({ answer: null, source: 'missing' });
  });

  it('formats salary from the structured range and returns notice period verbatim', () => {
    expect(resolveStructured('logistics', { label: 'Expected salary' }, profile)?.answer).toBe('INR 1800000-2200000');
    expect(resolveStructured('logistics', { label: 'Notice period' }, profile)?.answer).toBe('30 days');
  });

  it('declines EEO questions by default and picks Yes/No options correctly', () => {
    expect(resolveStructured('eeo', { label: 'Gender', options: ['Male', 'Female', 'Prefer not to say'] }, profile)?.answer).toBe('Prefer not to say');
    expect(pickYesNo(['Yes', 'No'], false)).toBe('No');
    expect(validateOption('yes', ['Yes', 'No'])).toBe('Yes');
    expect(validateOption('Maybe', ['Yes', 'No'])).toBeNull();
  });
});

describe('answerQuestion (long form)', () => {
  const good =
    'Northwind building payments APIs is the part that pulls me in. At Orbit I rebuilt the order-sync service on Node.js and PostgreSQL and cut sync latency by 40%, so I know how much reliability matters when money moves. I would like to bring that same care for latency and correctness to your backend team, and I also built LedgerLite on the side to practise role-based access design. That mix of production ownership at work and curiosity outside it is how I like to learn, and I think it fits a team that ships payments code every week.';

  it('writes a grounded answer and cites fact ids', async () => {
    const provider = fakeProvider(() => ({ answer: good, usedFacts: ['f1'], missing: [] }));
    const r = await answerQuestion({ label: 'Why do you want to work at Northwind?', fieldType: 'textarea' }, { provider, bank, profile, job });
    expect(r.source).toBe('llm');
    expect(r.answer).toContain('40%');
    expect(r.groundedFactIds).toEqual(['f1']);
    expect(provider.calls[0]).toContain('FACTS');
    // sensitive data never reaches the prompt
    expect(provider.calls[0]).not.toMatch(/18 LPA|30 days|1800000/);
  });

  it('retries with a critique when the first draft invents facts, then succeeds', async () => {
    const bad = good.replace('40%', '85%').replace('Node.js and PostgreSQL', 'Kafka and Redis');
    const provider = fakeProvider((_p, call) => ({ answer: call === 1 ? bad : good, usedFacts: [], missing: [] }));
    const r = await answerQuestion({ label: 'Why do you want to work at Northwind?', fieldType: 'textarea' }, { provider, bank, profile, job });
    expect(r.answer).toBe(good);
    expect(r.quality?.attempts).toBe(2);
    expect(provider.calls[1]).toMatch(/Fix this/);
  });

  it('gives an outline instead of a made-up answer when the model keeps inventing', async () => {
    const provider = fakeProvider(() => ({ answer: 'At Google I led a team of 12 engineers and scaled the platform to 5M users with Kafka, which cut costs by 70%. It was a big win for everyone involved there.', usedFacts: [], missing: [] }));
    const r = await answerQuestion({ label: 'Tell us about a time you led a project', fieldType: 'textarea' }, { provider, bank, profile, job });
    expect(r.answer).toBeNull();
    expect(r.requiresUserInput).toBe(true);
    expect(r.outline?.length).toBeGreaterThan(0);
  });

  it('does not call a model for identity fields or when no AI key exists', async () => {
    const provider = fakeProvider(() => ({}));
    await answerQuestion({ label: 'Email', fieldType: 'text' }, { provider, bank, profile, job });
    expect(provider.calls.length).toBe(0);
    const mock = new MockAIProvider();
    const r = await answerQuestion({ label: 'Why do you want to work here?', fieldType: 'textarea' }, { provider: mock, bank, profile, job });
    expect(r).toMatchObject({ answer: null, requiresUserInput: true });
    expect(r.outline?.length).toBeGreaterThan(0);
  });
});

describe('mapFormFields', () => {
  const fields: FormField[] = [
    { id: 'spon', name: 'spon', label: 'Will you require visa sponsorship?', type: 'select', options: ['Yes', 'No'], required: true } as FormField,
    { id: 'notice', name: 'notice', label: 'Notice period', type: 'text', required: true } as FormField,
    { id: 'degree', name: 'degree', label: 'Highest degree', type: 'select', options: ['B.Tech', 'M.Tech', 'MBA'], required: true } as FormField,
    { id: 'hear', name: 'hear', label: 'How did you hear about us?', type: 'select', options: ['LinkedIn', 'Referral'], required: true } as FormField,
    { id: 'why', name: 'why', label: 'Why do you want to work at Northwind?', type: 'textarea', required: true } as FormField,
  ];

  it('answers screening fields without the LLM, validates options and routes long text to the engine', async () => {
    const longAnswer =
      'Northwind building payments APIs is the part that pulls me in. At Orbit I rebuilt the order-sync service on Node.js and PostgreSQL and cut sync latency by 40%, so I know how much reliability matters when money moves, and I would like to bring that care to your backend team. I also built LedgerLite on my own time to practise role-based access design, which taught me to think about who can touch what. That habit of asking how things fail is what I would bring to the payments work here every day.';
    const provider = fakeProvider((prompt) => {
      if (prompt.startsWith('Fill each form field')) {
        // "Maybe" is not an option -> must be dropped; B.Tech is valid; hear-about-us is unknown -> null.
        return { values: { degree: 'B.Tech', hear: 'Maybe' }, missing: ['hear'] };
      }
      return { answer: longAnswer, usedFacts: ['f1'], missing: [] };
    });
    const r = await mapFormFields(fields, { provider, bank, profile, job });
    expect(r.mappedValues.spon).toBe('No');
    expect(r.mappedValues.notice).toBe('30 days');
    expect(r.mappedValues.degree).toBe('B.Tech');
    expect(r.mappedValues.hear).toBeUndefined();
    expect(r.missingFields).toContain('How did you hear about us?');
    expect(r.mappedValues.why).toContain('Northwind');
    // the short-field prompt carries facts but no salary / notice data
    const mapPrompt = provider.calls.find((c) => c.startsWith('Fill each form field')) ?? '';
    expect(mapPrompt).toContain('FACTS');
    expect(mapPrompt).not.toMatch(/18 LPA|1800000/);
  });

  it('reports required fields as missing when the provider fails', async () => {
    const provider = fakeProvider(() => {
      throw new Error('quota');
    });
    const r = await mapFormFields(fields, { provider, bank, profile, job });
    expect(r.mappedValues.spon).toBe('No');
    expect(r.missingFields).toEqual(expect.arrayContaining(['Highest degree', 'How did you hear about us?']));
  });
});

describe('answer bank matching', () => {
  const entry = (q: string, a: string, type = 'motivation') => ({
    id: q,
    question: q,
    normalizedQuestion: normalizeQuestion(q, 'Acme'),
    questionType: type,
    answer: a,
    useCount: 0,
  });

  it('treats the same question with a different company as the same', () => {
    expect(normalizeQuestion('Why do you want to work at Acme?', 'Acme')).toBe(normalizeQuestion('Why do you want to work at Northwind?', 'Northwind'));
    expect(similarity('a b c', 'a b d')).toBeCloseTo(0.5);
  });

  it('finds similar approved answers and ignores unrelated ones', () => {
    const entries = [entry('Why do you want to work at Acme?', 'answer A'), entry('Describe a conflict you resolved', 'answer B', 'behavioral')];
    const hit = findSimilar(entries, 'Why are you interested in working at Northwind?', 'motivation', { company: 'Northwind' });
    expect(hit.map((h) => h.answer)).toEqual(['answer A']);
    expect(findSimilar(entries, 'What is your favourite colour?', 'open_ended')).toEqual([]);
  });
});
