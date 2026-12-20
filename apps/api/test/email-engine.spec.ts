import type { CandidateProfileDto } from '@applypilot/shared-types';
import { MockAIProvider } from '../src/ai/ai-provider';
import { buildFactBank } from '../src/ai/quality/fact-bank';
import { fillTemplate, sentenceDiff, writeOutreach } from '../src/ai/quality/email-engine';

const profile = {
  id: 'p1',
  userId: 'u1',
  fullName: 'Arjun Rao',
  email: 'arjun@example.com',
  phone: '+91 98765 43210',
  currentDesignation: 'Backend Engineer',
  experienceYears: 3,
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
  preferences: { writing: { voice: 'friendly' } },
} as unknown as CandidateProfileDto;
const bank = buildFactBank({ profile });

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

const base = {
  channel: 'EMAIL' as const,
  intent: 'COLD' as const,
  recruiterName: 'Priya Shah',
  company: 'Northwind',
  roleTitle: 'Backend Engineer',
  contextKind: 'JD' as const,
  context: 'Northwind builds payments APIs. You will work on Node.js and PostgreSQL services.',
};

const goodBody = `Hi Priya,

I saw the Backend Engineer opening at Northwind and your focus on payments APIs caught my eye. At Orbit I built the order-sync service in Node.js and PostgreSQL, and sync latency dropped by 40%, so I know how much reliability matters when money moves.

Outside work I built LedgerLite, an expense tracker with role-based access, which taught me to think about who can touch what.

My resume is attached. Would you be open to a short call this week?

Best regards,
Arjun Rao`;

describe('templates', () => {
  it('fills variables and tidies a missing recruiter name', () => {
    expect(fillTemplate('Hi {{recruiter_first_name}}, I am {{my_name}} applying to {{company}}.', { recruiter_first_name: 'Priya', my_name: 'Arjun', company: 'Northwind' }).text).toBe('Hi Priya, I am Arjun applying to Northwind.');
    expect(fillTemplate('Hi {{recruiter_first_name}},\nHello', {}).text).toBe('Hi,\nHello');
  });

  it('reports variables it cannot fill instead of sending a raw placeholder', () => {
    expect(fillTemplate('At {{company}} for {{role}} {{nonsense}}', { company: 'Northwind' }).unresolved).toEqual(expect.arrayContaining(['role', 'nonsense']));
  });

  it('diffs by sentence', () => {
    const d = sentenceDiff('I like APIs. I am free on Monday.', 'I like APIs. I built LedgerLite last year.');
    expect(d).toEqual(
      expect.arrayContaining([
        { type: 'added', text: 'I built LedgerLite last year.' },
        { type: 'removed', text: 'I am free on Monday.' },
      ]),
    );
  });
});

describe('writeOutreach', () => {
  it('writes a grounded email with subject options and no template flag', async () => {
    const provider = fake(() => ({ subject: 'Backend Engineer - order-sync on Node.js and PostgreSQL', subjects: ['Backend Engineer - payments APIs', 'Quick intro for the Backend Engineer role'], body: goodBody }));
    const out = await writeOutreach(base, { provider, bank, profile });
    expect(out?.mode).toBe('generated');
    expect(out?.body).toContain('40%');
    expect(out?.subjectOptions.length).toBeGreaterThanOrEqual(2);
    // sensitive data never goes to the model
    expect(provider.calls.join('\n')).not.toMatch(/98765/);
  });

  it('retries with feedback when the first draft invents facts', async () => {
    const bad = goodBody.replace('40%', '85%').replace('Node.js and PostgreSQL', 'Kafka');
    const provider = fake((call) => ({ subject: 'Backend Engineer at Northwind', subjects: [], body: call === 1 ? bad : goodBody }));
    const out = await writeOutreach(base, { provider, bank, profile });
    expect(out?.body).toContain('40%');
    expect(out?.quality.attempts).toBe(2);
    expect(provider.calls[1]).toMatch(/Fix this/);
  });

  it('returns null (caller falls back) when the model keeps inventing, or there is no real provider', async () => {
    const provider = fake(() => ({ subject: 'x', subjects: [], body: goodBody.replace('40%', '85%') }));
    expect(await writeOutreach(base, { provider, bank, profile })).toBeNull();
    expect(await writeOutreach(base, { provider: new MockAIProvider(), bank, profile })).toBeNull();
  });

  it('follow-up uses a shorter length and the intent guide', async () => {
    const provider = fake(() => ({
      subject: 'Following up: Backend Engineer',
      subjects: [],
      body: 'Hi Priya,\n\nFollowing up on my note about the Backend Engineer role at Northwind. Since I wrote, I finished moving the Orbit order-sync service fully onto PostgreSQL, which cut sync latency by 40%. Happy to share more detail if useful, and I understand if the timing is not right.\n\nThanks,\nArjun Rao',
    }));
    const out = await writeOutreach({ ...base, intent: 'FOLLOW_UP' }, { provider, bank, profile });
    expect(out).not.toBeNull();
    expect(provider.calls[0]).toMatch(/Follow-up/);
  });

  it('requests 3 distinct subject angles, safe 200-char LinkedIn note target, and fresher-aware facts', async () => {
    const fresherProfile = {
      ...profile,
      experienceYears: 0,
      experiences: [],
      educations: [{ institution: 'NIT Trichy', degree: 'B.Tech', fieldOfStudy: 'CSE', endDate: '2026', grade: '8.7 CGPA' }],
      achievements: [{ title: 'Winner, Smart India Hackathon 2025', description: 'Built offline triage app.' }],
    } as unknown as CandidateProfileDto;
    const fresherBank = buildFactBank({ profile: fresherProfile });

    const emailProvider = fake(() => ({
      subject: 'LedgerLite (Redis) | Backend Intern at Northwind',
      subjects: ['Backend Intern at Northwind', 'Quick question about payments APIs'],
      body: 'Hi Priya,\n\nI am applying for the Backend Engineer role at Northwind. I built LedgerLite, an expense tracker with role-based access in Redis, and won Smart India Hackathon 2025.\n\nMy resume is attached. Would you be open to a quick chat?\n\nBest regards,\nArjun Rao',
    }));
    await writeOutreach(base, { provider: emailProvider, bank: fresherBank, profile: fresherProfile });
    expect(emailProvider.calls[0]).toContain('proof-led');
    expect(emailProvider.calls[0]).toContain('NIT Trichy');
    expect(emailProvider.calls[0]).toContain('Smart India Hackathon');

    const noteProvider = fake(() => ({
      subject: '',
      subjects: [],
      body: 'Hi Priya, applying for Backend Engineer at Northwind. Built LedgerLite with Redis. Would love to connect.',
    }));
    await writeOutreach({ ...base, channel: 'LINKEDIN', variant: 'note' }, { provider: noteProvider, bank: fresherBank, profile: fresherProfile });
    expect(noteProvider.calls[0]).toContain('AT MOST 200 characters');
  });

  describe('user template', () => {
    const tpl = `Hi {{recruiter_first_name}},\n\nI am interested in the {{role}} position at {{company}}. I have worked on backend services for a few years and I think I could be a good fit.\n\nThanks,\n{{my_name}}`;

    it('as-is only fills variables and never calls the model', async () => {
      const provider = fake(() => ({}));
      const out = await writeOutreach({ ...base, template: { body: tpl, subject: 'Application: {{role}}', mode: 'asis' } }, { provider, bank, profile });
      expect(provider.calls.length).toBe(0);
      expect(out?.mode).toBe('template-filled');
      expect(out?.body).toContain('Hi Priya,');
      expect(out?.body).toContain('Backend Engineer position at Northwind');
      expect(out?.subject).toBe('Application: Backend Engineer');
    });

    it('as-is flags claims in the template that are not in the profile, but keeps them', async () => {
      const out = await writeOutreach(
        { ...base, template: { body: 'Hi {{recruiter_first_name}}, I led a team of 20 engineers at Google.', mode: 'asis' } },
        { provider: fake(() => ({})), bank, profile },
      );
      expect(out?.body).toContain('led a team of 20');
      expect(out?.userClaimWarnings?.length).toBeGreaterThan(0);
    });

    it('improve keeps the structure and adds a grounded specific; shows what changed', async () => {
      const improved = `Hi Priya,\n\nI am interested in the Backend Engineer position at Northwind. At Orbit I built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%, and I think that fits your payments work.\n\nThanks,\nArjun Rao`;
      const provider = fake(() => ({ subject: 'Backend Engineer application', subjects: [], body: improved }));
      const out = await writeOutreach({ ...base, template: { body: tpl, mode: 'improve' } }, { provider, bank, profile });
      expect(out?.mode).toBe('template-improved');
      expect(out?.body.startsWith('Hi Priya,')).toBe(true);
      expect(out?.changes?.some((c) => c.type === 'added' && c.text.includes('40%'))).toBe(true);
      expect(provider.calls[0]).toContain('IMPROVE RULES');
      expect(provider.calls[0]).toContain('Hi Priya,'); // variables filled before the model sees the text
    });

    it('improve rejects invented additions and restructuring', async () => {
      const invented = `Hi Priya,\n\nI am interested in the Backend Engineer position at Northwind. At Orbit I scaled the platform to 5M users with Kafka.\n\nThanks,\nArjun Rao`;
      const provider = fake(() => ({ subject: 's', subjects: [], body: invented }));
      expect(await writeOutreach({ ...base, template: { body: tpl, mode: 'improve' } }, { provider, bank, profile })).toBeNull();
    });

    it('returns null when a template variable cannot be filled', async () => {
      const out = await writeOutreach({ ...base, company: undefined, template: { body: 'I like {{company}}.', mode: 'improve' } }, { provider: fake(() => ({})), bank, profile });
      expect(out).toBeNull();
    });
  });
});
