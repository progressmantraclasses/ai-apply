import JSZip from 'jszip';
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { MockAIProvider } from '../src/ai/ai-provider';
import { answerQuestion, classifyQuestion } from '../src/ai/quality/answer-engine';
import { closingFor, salutationFor, writeCoverLetter } from '../src/ai/quality/cover-letter-engine';
import { buildFactBank } from '../src/ai/quality/fact-bank';
import { renderLetterDocx, renderLetterPdf } from '../src/resumes/resume-render';

const profile = {
  id: 'p1',
  userId: 'u1',
  fullName: 'Arjun Rao',
  email: 'arjun@example.com',
  experienceYears: 3,
  isDefault: true,
  skills: [{ name: 'Node.js' }, { name: 'PostgreSQL' }, { name: 'Docker' }],
  experiences: [
    {
      company: 'Orbit',
      designation: 'Software Engineer',
      isCurrent: true,
      description: '- Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.\n- Containerised deployments with Docker.',
    },
  ],
  projects: [{ title: 'LedgerLite', description: 'Expense tracker API with role-based access.', technologies: ['Redis'] }],
  preferences: { writing: { voice: 'friendly' } },
} as unknown as CandidateProfileDto;
const bank = buildFactBank({ profile });

const job = {
  company: 'Northwind',
  jobTitle: 'Backend Engineer',
  jobDescription: 'Northwind builds payments APIs used by small shops.\nRequirements:\n- Node.js\n- PostgreSQL\n- Docker\n\nNice to have:\n- Kafka',
};

function fake(reply: (call: number, prompt: string) => unknown) {
  const calls: string[] = [];
  const p = new MockAIProvider() as MockAIProvider & { calls: string[] };
  Object.assign(p, {
    providerName: 'fake',
    modelName: 'fake-1',
    calls,
    isConfigured: () => true,
    generateJson: async (params: { prompt: string }) => {
      calls.push(params.prompt);
      return { provider: 'fake', model: 'fake-1', data: reply(calls.length, params.prompt) };
    },
  });
  return p;
}

const good = [
  'Payments software is unforgiving: when a sync is late, a shop owner sees the wrong balance. That is why the Backend Engineer role at Northwind, building payments APIs for small shops, is the one I wanted to write about. Reading how your team describes the work, the part that stands out is how much of it is about getting small, boring things exactly right.',
  'At Orbit I built the order-sync service in Node.js and PostgreSQL, and sync latency dropped by 40%. I also containerised our deployments with Docker, so the service we shipped ran the same way on every machine, from a laptop to production. Outside work I built LedgerLite, an expense tracker API with role-based access, which taught me to think carefully about who is allowed to touch which record and what happens when two requests collide.',
  'Those three things line up closely with what you are asking for: Node.js services, PostgreSQL as the source of truth, and Docker in the delivery path. I would enjoy bringing the same habit of measuring before and after to your team, starting with whatever part of the payments flow needs it most, and learning the parts of your system I have not touched yet.',
  'I would be glad to walk you through the order-sync design, including the mistakes I made along the way, whenever it suits you.',
];

describe('classification', () => {
  it('recognises cover letter fields', () => {
    expect(classifyQuestion({ label: 'Cover Letter', fieldType: 'textarea' })).toBe('cover_letter');
    expect(classifyQuestion({ label: 'Please add a cover note', fieldType: 'textarea' })).toBe('cover_letter');
  });
});

describe('writeCoverLetter', () => {
  it('writes a grounded, company-specific letter with correct salutation and sign-off', async () => {
    const provider = fake(() => ({ paragraphs: good }));
    const out = await writeCoverLetter({ ...job, recruiterName: 'Priya Shah' }, { provider, bank, profile });
    expect(out).not.toBeNull();
    expect(out!.text.startsWith('Dear Priya,')).toBe(true);
    expect(out!.text.trimEnd().endsWith('Arjun Rao')).toBe(true);
    expect(out!.text).toContain('Northwind');
    expect(out!.text).toContain('40%');
    const prompt = provider.calls[0];
    expect(prompt).toContain('Requirements the candidate genuinely meets');
    expect(prompt).toContain('does NOT list'); // Kafka must never be claimed
    expect(prompt).not.toContain('arjun@example.com');
  });

  it('rejects letters that skip the company, invent facts, or are the wrong length - then retries with feedback', async () => {
    const generic = ['I am a hard-working developer with a proven track record.'];
    const invented = [...good.slice(0, 2), 'At Google I led a team of 12 and scaled our Kafka pipeline to 5M users.', good[3]];
    const provider = fake((call) => ({ paragraphs: call === 1 ? generic : call === 2 ? invented : good }));
    const out = await writeCoverLetter(job, { provider, bank, profile });
    expect(out?.quality.attempts).toBe(3);
    expect(out?.text).not.toContain('Google');
    expect(provider.calls[1]).toMatch(/Fix this/);
  });

  it('returns null if it never produces a grounded letter, and for mock providers', async () => {
    const provider = fake(() => ({ paragraphs: [...good.slice(0, 2), 'I won the Turing Award in 2019 with 99% accuracy.', good[3]] }));
    expect(await writeCoverLetter(job, { provider, bank, profile })).toBeNull();
    expect(await writeCoverLetter(job, { provider: new MockAIProvider(), bank, profile })).toBeNull();
  });

  it('short variant has its own length range and avoids reusing a recent letter', async () => {
    const short = [
      'Northwind building payments APIs for small shops is what drew me to the Backend Engineer role. At Orbit I built the order-sync service in Node.js and PostgreSQL and cut sync latency by 40%, and I also containerised its deployments with Docker.',
      'I built LedgerLite on my own time to practise role-based access design, so the problems your team works on feel familiar. I would be glad to talk through how that experience carries over to your team.',
    ];
    const provider = fake(() => ({ paragraphs: short }));
    const out = await writeCoverLetter({ ...job, variant: 'SHORT' }, { provider, bank, profile });
    expect(out?.variant).toBe('SHORT');
    const again = await writeCoverLetter({ ...job, variant: 'SHORT', recentLetters: [short.join('\n\n')] }, { provider, bank, profile });
    // still accepted (reuse is a soft issue), but the model was told to rewrite it
    expect(again).not.toBeNull();
    expect(provider.calls.some((c) => /too similar to a previous letter/.test(c))).toBe(true);
  });

  it('fresher letters lean on projects', async () => {
    const fresher = { ...profile, experienceYears: 0 } as CandidateProfileDto;
    const provider = fake(() => ({ paragraphs: good }));
    await writeCoverLetter(job, { provider, bank: buildFactBank({ profile: fresher }), profile: fresher });
    expect(provider.calls[0]).toContain('early-career');
  });

  it('is used for cover-letter text fields in forms', async () => {
    const provider = fake(() => ({ paragraphs: good }));
    const r = await answerQuestion({ label: 'Cover Letter', fieldType: 'textarea' }, { provider, bank, profile, job: { title: job.jobTitle, company: job.company, description: job.jobDescription } });
    expect(r.type).toBe('cover_letter');
    expect(r.answer).toContain('Dear Hiring Team,');
  });

  it('helpers', () => {
    expect(salutationFor()).toBe('Dear Hiring Team,');
    expect(closingFor({ ...profile, preferences: { writing: { signature: 'Arjun Rao | +91 98765' } } } as CandidateProfileDto)).toBe('Best regards,\nArjun Rao | +91 98765');
  });
});

describe('letter export', () => {
  const doc = { name: 'José Müller', contact: 'jose@example.com', text: `Dear Priya,\n\n${good[0]}\n\nBest regards,\nJosé Müller` };
  it('renders a PDF with accents and a DOCX with real text', async () => {
    const pdf = renderLetterPdf(doc).toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain('Jos\\351 M\\374ller');
    const zip = await JSZip.loadAsync(await renderLetterDocx({ ...doc, name: 'अर्जुन राव' }));
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('अर्जुन राव');
    expect(xml).toContain('Dear Priya,');
  });
});
