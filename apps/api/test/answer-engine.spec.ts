import type { CandidateProfileDto, FormField } from '@applypilot/shared-types';
import { MockAIProvider } from '../src/ai/ai-provider';
import { findSimilar, normalizeQuestion, similarity } from '../src/ai/quality/answer-bank';
import { answerQuestion, classifyQuestion, clearAnswerCache, pickYesNo, resolveStructured, validateOption } from '../src/ai/quality/answer-engine';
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

  it('resolves India academic fields, separates current vs expected CTC, and converts LPA/INR', () => {
    const fresher = {
      ...profile,
      experienceYears: 0,
      expectedSalary: '6 LPA',
      noticePeriod: 'Immediate',
      educations: [{ institution: 'NIT Surathkal', degree: 'B.Tech', fieldOfStudy: 'Computer Science', endDate: '2027', grade: '8.6/10' }],
      experiences: [],
      preferences: {
        academics: { batchYear: 2027, degree: 'B.Tech', branch: 'Computer Science', cgpa: 8.6, tenthPercent: 94, twelfthPercent: 91, activeBacklogs: 0 },
      },
    } as unknown as CandidateProfileDto;

    expect(classifyQuestion({ label: 'What is your CGPA?', fieldType: 'text' })).toBe('numeric');
    expect(classifyQuestion({ label: '10th percentage', fieldType: 'text' })).toBe('numeric');
    expect(classifyQuestion({ label: '12th marks (%)', fieldType: 'text' })).toBe('numeric');
    expect(classifyQuestion({ label: 'Any active backlogs?', fieldType: 'text' })).toBe('yes_no');
    expect(classifyQuestion({ label: 'Year of passing', fieldType: 'text' })).toBe('numeric');
    expect(classifyQuestion({ label: 'Date of birth', fieldType: 'text' })).toBe('identity');
    expect(classifyQuestion({ label: 'Are you willing to work in night shifts?', fieldType: 'text' })).toBe('yes_no');
    expect(classifyQuestion({ label: 'Describe your project', fieldType: 'text', maxLength: 250 })).toBe('behavioral');

    expect(resolveStructured('numeric', { label: 'CGPA', options: ['Below 6.0', '6.0 - 7.5', '7.5 - 9.0', 'Above 9.0'] }, fresher)?.answer).toBe('7.5 - 9.0');
    expect(resolveStructured('numeric', { label: '10th percentage' }, fresher)?.answer).toBe('94');
    expect(resolveStructured('numeric', { label: '12th percentage', options: ['< 80%', '80-90%', '90%+'] }, fresher)?.answer).toBe('90%+');
    expect(resolveStructured('yes_no', { label: 'Any active backlogs?', options: ['Yes', 'No'] }, fresher)?.answer).toBe('No');
    expect(resolveStructured('numeric', { label: 'Number of active backlogs', options: ['None', '1', '2+'] }, fresher)?.answer).toBe('None');
    expect(resolveStructured('numeric', { label: 'Graduation year' }, fresher)?.answer).toBe('2027');
    expect(resolveStructured('identity', { label: 'Highest degree', options: ['B.Tech / B.E.', 'M.Tech', 'MBA'] }, fresher)?.answer).toBe('B.Tech / B.E.');
    expect(resolveStructured('identity', { label: 'Branch / Specialization' }, fresher)?.answer).toBe('Computer Science');
    expect(resolveStructured('identity', { label: 'College name' }, fresher)?.answer).toBe('NIT Surathkal');
    expect(resolveStructured('yes_no', { label: 'Are you currently employed?' }, fresher)).toMatchObject({ answer: null, source: 'missing' });
    expect(resolveStructured('identity', { label: 'Date of birth' }, fresher)).toMatchObject({ answer: null, source: 'missing' });
    expect(resolveStructured('yes_no', { label: 'Willing to work in night shift?' }, fresher)).toMatchObject({ answer: null, source: 'missing' });

    // Current CTC must never leak expectedSalary.
    expect(resolveStructured('logistics', { label: 'Current CTC' }, fresher)).toMatchObject({ answer: null, source: 'missing' });
    expect(resolveStructured('logistics', { label: 'Expected annual CTC in INR' }, fresher)?.answer).toBe('600000');
    expect(resolveStructured('logistics', { label: 'Expected CTC in LPA' }, profile)?.answer).toBe('18-22 LPA');
    expect(resolveStructured('logistics', { label: 'Expected CTC (LPA)', fieldType: 'number' }, profile)?.answer).toBe('18');
  });

  it('matches equivalent experience, notice period, and numeric range options safely', () => {
    expect(validateOption('0', ['Fresher', '1-2 years', '3-5 years'])).toBe('Fresher');
    expect(validateOption('0', ['0-1 years', '1-3 years', '3+ years'])).toBe('0-1 years');
    expect(validateOption('3', ['0-1 years', '2-4 years', '5+ years'])).toBe('2-4 years');
    expect(validateOption('30 days', ['Immediate', '15 days', '1 month', '2 months'])).toBe('1 month');
    expect(validateOption('Immediate', ['0-15 days', '15-30 days', '60 days'])).toBe('0-15 days');
    expect(validateOption('15 days', ['0-15 days', '1-3 months'])).toBe('0-15 days');
    expect(validateOption('60 days', ['0-15 days', '1-3 months'])).toBe('1-3 months');
    expect(validateOption('0', ['Yes', 'No'])).toBeNull();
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
  beforeEach(() => clearAnswerCache());

  const fields: FormField[] = [
    { id: 'spon', name: 'spon', label: 'Will you require visa sponsorship?', type: 'select', options: ['Yes', 'No'], required: true } as FormField,
    { id: 'notice', name: 'notice', label: 'Notice period', type: 'text', required: true } as FormField,
    { id: 'degree', name: 'degree', label: 'Highest degree', type: 'select', options: ['B.Tech', 'M.Tech', 'MBA'], required: true } as FormField,
    { id: 'hear', name: 'hear', label: 'How did you hear about us?', type: 'select', options: ['LinkedIn', 'Referral'], required: true } as FormField,
    { id: 'why', name: 'why', label: 'Why do you want to work at Northwind?', type: 'textarea', required: true } as FormField,
    { id: 'lang', name: 'lang', label: 'Primary backend technology', type: 'text', required: false } as FormField,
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
    // Highest degree now resolves deterministically from profile.educations[0] even when the LLM fails.
    expect(r.mappedValues.degree).toBe('B.Tech');
    expect(r.missingFields).toEqual(expect.arrayContaining(['How did you hear about us?', 'Why do you want to work at Northwind?']));
  });

  it('answers more than 6 long-form fields on a single page and enforces short-field maxLength', async () => {
    const longAnswer =
      'Northwind building payments APIs is the part that pulls me in. At Orbit I rebuilt the order-sync service on Node.js and PostgreSQL and cut sync latency by 40%, so I know how much reliability matters when money moves, and I would like to bring that care to your backend team. I also built LedgerLite on my own time to practise role-based access design, which taught me to think about who can touch what. That habit of asking how things fail is what I would bring to the payments work here every day.';
    const manyFields: FormField[] = [
      { id: 'short1', name: 'short1', label: 'Current location note', type: 'text', maxLength: 10, required: false } as FormField,
      ...Array.from({ length: 8 }, (_, idx) => ({
        id: `long${idx + 1}`,
        name: `long${idx + 1}`,
        label: `Why do you want to work at Northwind? (Part ${idx + 1})`,
        type: 'textarea',
        required: true,
      }) as FormField),
    ];
    const provider = fakeProvider((prompt) => {
      if (prompt.startsWith('Fill each form field')) {
        return { values: { short1: 'Orbit engineer in India' }, missing: [] };
      }
      return { answer: longAnswer, usedFacts: ['f1'], missing: [] };
    });
    const r = await mapFormFields(manyFields, { provider, bank, profile, job });
    expect(Object.keys(r.mappedValues).filter((k) => k.startsWith('long')).length).toBe(8);
    expect(r.missingFields).not.toContain('Why do you want to work at Northwind? (Part 8)');
    expect((r.mappedValues.short1 ?? '').length).toBeLessThanOrEqual(10);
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
