import type { FormField } from '@applypilot/shared-types';
import { MockAIProvider, OpenAICompatibleProvider } from '../src/ai/ai-provider';
import { AIService } from '../src/ai/ai.module';
import { answerQuestion, clearAnswerCache } from '../src/ai/quality/answer-engine';
import { buildFactBank } from '../src/ai/quality/fact-bank';
import { mapFormFields } from '../src/ai/quality/form-fill';
import { experienced } from './form-coverage.spec';

const JD = [
  'About us: Northwind builds a payments platform for small shops.',
  ...Array.from({ length: 40 }, (_, i) => `We have many perks and benefits, number ${i}, for every employee.`),
  'Requirements:',
  '- 3+ years building APIs with Node.js and PostgreSQL',
  '- Experience with ledger reconciliation at scale',
].join('\n');
const job = { title: 'Backend Engineer', company: 'Northwind', description: JD };
const profile = {
  ...experienced,
  preferences: {
    ...experienced.preferences,
    writing: { ...experienced.preferences?.writing, headline: 'Backend engineer for payment systems', careerGoal: 'own a payments service end to end' },
  },
} as typeof experienced;
const resumeData = {
  experiences: [
    { company: 'Orbit', designation: 'Backend Engineer', description: '- Built ledger reconciliation in Node.js and PostgreSQL for 2 million rows a day.' },
  ],
};
const bank = buildFactBank({ profile, resumeData: resumeData as never });
const LONG =
  'Northwind building a payments platform for small shops is what pulls me in. At Orbit I built ledger reconciliation in Node.js and PostgreSQL for 2 million rows a day, so I know how much care is needed when money moves. I also cut sync latency by 40% in the order-sync service, and I would like to bring that habit of measuring first to your backend team. LedgerLite, my own expense tracker, taught me to think about who can touch what, and that is how I would approach the ledger work here.';

class FakeProvider extends MockAIProvider {
  override readonly providerName = 'fake';
  override readonly modelName = 'fake-1';
  prompts: string[] = [];
  active = 0;
  peak = 0;
  constructor(private readonly reply: (prompt: string) => unknown) {
    super();
  }
  override isConfigured() {
    return true;
  }
  override async generateJson(p: { system: string; prompt: string }) {
    this.prompts.push(p.prompt);
    this.peak = Math.max(this.peak, ++this.active);
    await new Promise((r) => setTimeout(r, 5));
    this.active--;
    return { provider: 'fake', model: 'fake-1', data: this.reply(p.prompt) };
  }
}

const answerAll = (prompt: string) => {
  if (prompt.startsWith('Fill each form field')) return { values: {}, evidence: {} };
  if (prompt.startsWith('Answer each application question')) {
    return { answers: Object.fromEntries([...prompt.matchAll(/^\((\w+)\) /gm)].map((m) => [m[1], { answer: LONG, usedFacts: [] }])) };
  }
  return { answer: LONG, usedFacts: [], missing: [] };
};
const field = (id: string, label: string, type = 'textarea', extra: Partial<FormField> = {}): FormField =>
  ({ id, name: id, label, type, required: true, ...extra }) as FormField;

function service(provider: FakeProvider, over: Record<string, unknown> = {}) {
  const logs: unknown[] = [];
  const prisma = {
    userSetting: { findUnique: async () => null },
    subscription: { findFirst: async () => null },
    automationSession: { findMany: async () => [] },
    resume: { findFirst: async () => ({ parsedText: null, parsedData: resumeData }) },
    job: { findUnique: async () => null },
    answerBankEntry: { findMany: async () => [] },
    aiGeneration: { create: async (x: unknown) => void logs.push(x) },
    ...over,
  };
  const svc = new AIService(prisma as never, { getById: async () => profile } as never);
  jest.spyOn(svc, 'getProvider').mockReturnValue(provider);
  return { svc, logs };
}

describe('form filling with a model', () => {
  beforeEach(() => clearAnswerCache());

  it('sends facts from profile and resume, the job requirements, company and writing profile', async () => {
    const p = new FakeProvider(answerAll);
    await answerQuestion({ label: 'Why do you want to work at Northwind?', fieldType: 'textarea' }, { provider: p, bank, profile, job });
    const [prompt] = p.prompts;
    expect(prompt).toContain('Backend Engineer at Northwind');
    expect(prompt).toContain('ledger reconciliation in Node.js and PostgreSQL for 2 million rows'); // resume only
    expect(prompt).toContain('LedgerLite'); // profile only
    expect(prompt).toContain('Experience with ledger reconciliation at scale'); // last line of a long JD
    expect(prompt).toContain('own a payments service end to end');
    expect(prompt).toContain('Backend engineer for payment systems');
    expect(prompt).not.toMatch(/18 LPA|1800000|30 days|7065273202|arjun@example/);
  });

  it('adds pay or notice only when the question asks for it', async () => {
    const p = new FakeProvider(answerAll);
    await answerQuestion({ label: 'Describe your availability and how soon you can join us', fieldType: 'textarea' }, { provider: p, bank, profile, job });
    expect(p.prompts[0]).toContain('Notice period: 30 days');
    expect(p.prompts[0]).not.toContain('18 LPA');
  });

  it('answers known fields at once in the fast phase and lists what is left', async () => {
    const p = new FakeProvider(answerAll);
    const { svc, logs } = service(p);
    const res = await svc.fillForm('u1', {
      profileId: 'p1',
      fastOnly: true,
      fields: [field('email', 'Email', 'email'), field('pan', 'PAN Number', 'text'), field('why', 'Why do you want to join us?')],
    });
    expect(res.mappedValues).toEqual({ email: 'arjun@example.com' });
    expect(res.pendingFieldIds).toEqual(['why']);
    expect(res.missingFields).toEqual(['PAN Number']);
    expect(p.prompts).toHaveLength(0);
    expect(logs).toHaveLength(0);
  });

  it('groups many long questions into at most four parallel calls', async () => {
    const p = new FakeProvider(answerAll);
    const fields = Array.from({ length: 12 }, (_, i) => field(`q${i}`, `Why do you want to work at Northwind? (Part ${i})`));
    const res = await mapFormFields([...fields, field('lang', 'Primary backend technology', 'text')], { provider: p, bank, profile, job });
    expect(Object.keys(res.mappedValues)).toHaveLength(12);
    expect(p.prompts).toHaveLength(5); // 4 groups + 1 short batch
    expect(p.peak).toBeLessThanOrEqual(4);
  });

  it('makes one call per good answer and no judge call', async () => {
    const p = new FakeProvider(answerAll);
    const res = await mapFormFields([field('why', 'Why do you want to work at Northwind?')], { provider: p, bank, profile, job });
    expect(res.mappedValues.why).toBe(LONG);
    expect(p.prompts).toHaveLength(1);
    await mapFormFields([field('why', 'Why do you want to work at Northwind?')], { provider: p, bank, profile, job });
    expect(p.prompts).toHaveLength(1); // same question, job and facts: reused
    await mapFormFields([field('why', 'Why do you want to work at Northwind?')], { provider: p, bank, profile, job: { ...job, description: 'Requirements:\n- Payments platform for small shops in Go' } });
    expect(p.prompts).toHaveLength(2); // another job is a new answer
  });

  it('reuses an approved answer for the same company, and never one that names another company', async () => {
    const p = new FakeProvider(answerAll);
    const entry = (companyName: string) => [{ question: 'Why do you want to work here?', answer: LONG, companyName }];
    const q = { label: 'Why do you want to work here?', fieldType: 'textarea' };
    const same = await answerQuestion(q, { provider: p, bank, profile, job, similarApproved: entry('Northwind') });
    expect(same).toMatchObject({ source: 'answer_bank', answer: LONG });
    expect(p.prompts).toHaveLength(0);
    await answerQuestion(q, { provider: p, bank, profile, job: { ...job, company: 'Contoso' }, similarApproved: entry('Northwind') });
    expect(p.prompts.length).toBeGreaterThan(0);
  });

  it('takes a yes from the model only with a fact behind it, and never its no', async () => {
    const YN = ['Yes', 'No'];
    const p = new FakeProvider(() => ({ values: { a: 'Yes', b: 'Yes', c: 'No' }, evidence: { a: 'f1', b: 'f999' } }));
    const res = await mapFormFields(
      ['a', 'b', 'c'].map((id) => field(id, `Do you have experience with ${id === 'a' ? 'backend services' : id === 'b' ? 'Kubernetes' : 'COBOL'}?`, 'radio', { options: YN })),
      { provider: p, bank, profile, job },
    );
    expect(res.mappedValues).toEqual({ a: 'Yes' });
    expect(res.needsReview).toHaveLength(1);
    expect(res.unanswered.map((u) => u.id)).toEqual(['b', 'c']);
  });

  it('gives options back exactly as the page wrote them and accepts over-long labels', async () => {
    const { svc } = service(new FakeProvider(answerAll));
    const res = await svc.fillForm('u1', { profileId: 'p1', fields: [field('r', 'Are you willing to relocate?', 'radio', { options: ['  Yes ', 'No'] })] });
    expect(res.mappedValues.r).toBe('  Yes ');
  });

  it('does not ask a model to choose demographics, consent or unknown facts for the user', async () => {
    const p = new FakeProvider(() => ({ selectedOption: 'General' }));
    const pick = jest.spyOn(p, 'selectBestOption');
    const { svc } = service(p);
    for (const [label, options] of [
      ['Caste Category', ['General', 'OBC', 'SC', 'ST']],
      ['I agree to the terms and conditions', ['Yes', 'No']],
      ['Have you ever been convicted of a crime?', ['Yes', 'No']],
    ] as const) {
      expect((await svc.selectOption('u1', { profileId: 'p1', label, desiredValue: '', options: [...options] })).selectedOption).toBeNull();
    }
    expect((await svc.selectOption('u1', { label: 'Degree', desiredValue: 'B.Tech', options: ["Bachelor's Degree", "Master's Degree"] })).selectedOption).toBe("Bachelor's Degree");
    expect(pick).not.toHaveBeenCalled();
  });

  it('never sends the raw profile from the provider-level form methods', async () => {
    const p = new OpenAICompatibleProvider('test-key', 'https://llm.invalid/v1', 'openai', 'm');
    const sent: Array<{ prompt: string; maxTokens?: number }> = [];
    jest.spyOn(p, 'generateJson').mockImplementation(async (x) => {
      sent.push(x);
      return { provider: 'openai', model: 'm', data: {} };
    });
    const params = { profile, jobTitle: job.title, companyName: job.company, jobDescription: JD };
    await p.mapFullForm({ ...params, fields: [field('lang', 'Primary backend technology', 'text')] });
    await p.generateAnswer({ ...params, question: 'What is your main backend skill?' });
    expect(sent).toHaveLength(2);
    for (const s of sent) {
      expect(s.prompt).toContain('Experience with ledger reconciliation at scale');
      expect(s.prompt).not.toMatch(/18 LPA|1800000|30 days|7065273202|noticePeriod|eeo/);
      expect(s.maxTokens).toBeLessThanOrEqual(2000);
    }
  });
});
