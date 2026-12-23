import { encryptSecret } from '../src/common/ai-keys.util';
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { createDraftStore, intentFromChat } from '../../extension/src/popup/outreach-drafts';
import {
  buildOutreachPrompt,
  buildTemplateOutreach,
  compactJson,
  findUngroundedClaims,
  linkedinLimit,
  MockAIProvider,
  normalizeOutreachDraft,
  parseOutreachJson,
  truncateAtSentence,
} from '../src/ai/ai-provider';
import { buildFactBank } from '../src/ai/quality/fact-bank';
import { checkGrounding } from '../src/ai/quality/grounding';
import { checkStyle } from '../src/ai/quality/humanizer';
import { digestContext, roleFromText } from '../src/ai/quality/outreach-context';
import { toClause } from '../src/ai/quality/outreach-template';
import {
  buildRawMessage,
  GmailService,
  isValidEmail,
  OutreachService,
  signOAuthState,
  verifyOAuthState,
} from '../src/outreach/outreach.module';

const profile = {
  id: 'p1',
  userId: 'u1',
  fullName: 'Asha Verma',
  email: 'asha@example.com',
  phone: '+91 98000 00000',
  linkedinUrl: 'https://linkedin.com/in/asha',
  currentDesignation: 'Backend Developer',
  experienceYears: 2,
  skills: [{ name: 'TypeScript' }, { name: 'PostgreSQL' }, { name: 'Docker' }, { name: 'Rust' }],
  experiences: [
    { company: 'Zeta', designation: 'Sales Associate', description: 'Handled retail billing.' },
    {
      company: 'Acme',
      designation: 'SDE Intern',
      description: 'Built REST APIs in TypeScript and tuned PostgreSQL queries, cutting page load time.',
    },
  ],
  projects: [
    { title: 'Weather App', description: 'Simple weather widget.', technologies: ['HTML'] },
    {
      title: 'JobPilot',
      description: 'Job application tracker with a NestJS backend and PostgreSQL storage.',
      technologies: ['NestJS', 'PostgreSQL', 'Docker'],
    },
  ],
} as unknown as CandidateProfileDto;

describe('outreach: OAuth state', () => {
  it('round-trips and rejects tampered / expired state', () => {
    const state = signOAuthState('user-1');
    expect(verifyOAuthState(state)).toBe('user-1');
    expect(verifyOAuthState(`${state}x`)).toBeNull();
    expect(verifyOAuthState('garbage')).toBeNull();
    expect(verifyOAuthState(signOAuthState('user-1', Date.now() - 11 * 60 * 1000))).toBeNull();
  });
});

describe('outreach: email validation & MIME', () => {
  it('validates recruiter addresses', () => {
    expect(isValidEmail('hr@company.com')).toBe(true);
    expect(isValidEmail('hr@company')).toBe(false);
    expect(isValidEmail('a b@c.com')).toBe(false);
    expect(isValidEmail('a@b.com, c@d.com')).toBe(false);
  });

  it('builds a base64url MIME message with resume attachment', async () => {
    const raw = await buildRawMessage({
      from: '"Asha" <asha@gmail.com>',
      to: 'hr@acme.com',
      subject: 'Hello',
      text: 'Body text',
      attachment: { filename: 'Asha.pdf', content: Buffer.from('%PDF-1.4'), contentType: 'application/pdf' },
    });
    const mime = Buffer.from(raw, 'base64url').toString('utf8');
    expect(mime).toContain('To: hr@acme.com');
    expect(mime).toContain('Subject: Hello');
    expect(mime).toContain('filename=Asha.pdf');
    expect(raw).not.toMatch(/[+/=]/);
  });
});

describe('outreach: AI drafts', () => {
  it('LinkedIn connection note is grounded in profile and <= 300 chars', async () => {
    const out = await new MockAIProvider().generateOutreach({
      channel: 'LINKEDIN',
      variant: 'note',
      tone: 'concise',
      profile,
      recruiterName: 'Rohit Sharma',
      company: 'Globex',
      roleTitle: 'Backend Engineer',
      context: 'We need TypeScript and PostgreSQL experience',
      contextKind: 'POST',
    });
    expect(out.data.subject).toBe('');
    expect(out.data.body.length).toBeLessThanOrEqual(300);
    expect(out.data.body).toContain('Hi Rohit');
    expect(out.data.body).toContain('TypeScript');
    expect(out.data.body).not.toContain('Rust'); // irrelevant skill not stuffed in
  });

  it('LinkedIn DM names the most relevant experience and project for the role, within limits', async () => {
    const out = await new MockAIProvider().generateOutreach({
      channel: 'LINKEDIN',
      tone: 'professional',
      profile,
      recruiterName: 'Rohit Sharma',
      roleTitle: 'Backend Developer Intern',
      context: 'Looking for NestJS and PostgreSQL skills',
      contextKind: 'JD',
    });
    const b = out.data.body;
    expect(b.length).toBeGreaterThan(300);
    expect(b.length).toBeLessThanOrEqual(900);
    expect(b).toContain('Hi Rohit');
    expect(b).toContain('Backend Developer Intern');
    expect(b).toContain('SDE Intern at Acme'); // relevant experience beats the unrelated first one
    expect(b).not.toContain('Zeta');
    expect(b).toContain('JobPilot'); // relevant project beats the weather widget
    expect(b).toContain('NestJS');
    expect(b).toContain('Asha Verma');
    expect(b).not.toMatch(/\[[A-Za-z ]+\]/);
  });

  it('DM falls back to skills when there are no projects or experience, and never invents', () => {
    const d = buildTemplateOutreach({
      channel: 'LINKEDIN',
      tone: 'professional',
      profile: { ...profile, experiences: [], projects: [] } as unknown as CandidateProfileDto,
      roleTitle: 'Product Analyst',
    });
    expect(d.body).toContain('TypeScript');
    expect(d.body).not.toContain('Acme');
    expect(d.body).not.toContain('JobPilot');
  });

  it('email draft has subject, signature and mentions attachment', () => {
    const d = buildTemplateOutreach({
      channel: 'EMAIL',
      tone: 'professional',
      profile,
      company: 'Globex',
      roleTitle: 'Backend Engineer',
      contextKind: 'JD',
      context: 'Docker required',
    });
    expect(d.subject).toBe('Application for Backend Engineer at Globex - Asha Verma');
    expect(d.body).toContain('attached my resume');
    expect(d.body).toContain('Asha Verma');
    expect(d.body).not.toMatch(/\[[A-Za-z ]+\]/);
    // No banned clichés, no missing article, no double period, and includes strongest experience proof line.
    expect(d.body).not.toMatch(/express my interest|would welcome a chance|love to be considered|My core strengths:|Thank you for your time\./i);
    expect(d.body).toContain('built REST APIs in TypeScript');
    expect(d.body).not.toContain('..');
  });

  it('fallback LinkedIn note uses safe 200-char target, proper article, and never truncates the ask', () => {
    const sdeProfile = {
      ...profile,
      currentDesignation: 'SDE Intern',
    } as unknown as CandidateProfileDto;
    const note = buildTemplateOutreach({
      channel: 'LINKEDIN',
      variant: 'note',
      tone: 'concise',
      profile: sdeProfile,
      recruiterName: 'Priya Nair',
      company: 'Razorpay',
      roleTitle: 'SDE Intern',
      contextKind: 'JD',
      context: 'Looking for TypeScript and PostgreSQL',
    });
    expect(note.body.length).toBeLessThanOrEqual(200);
    expect(note.body).not.toContain('…');
    expect(note.body).toMatch(/Would love to connect\.$/);
    expect(note.body).not.toMatch(/love to be considered|My core strengths:/i);

    const dm = buildTemplateOutreach({
      channel: 'LINKEDIN',
      tone: 'professional',
      profile: sdeProfile,
      recruiterName: 'Priya Nair',
      company: 'Razorpay',
      roleTitle: 'SDE Intern',
    });
    expect(dm.body).toContain("I'm an SDE Intern.");
    expect(dm.body).toContain('as an SDE Intern at Acme');
    expect(dm.body).not.toContain('..');
  });

  it('normalizes LLM output: trims LinkedIn length, rejects empty', () => {
    const base = { channel: 'LINKEDIN' as const, tone: 'concise' as const, profile };
    const n = normalizeOutreachDraft({ subject: 'x', body: 'a'.repeat(1500) }, base);
    expect(n.body.length).toBe(900);
    expect(normalizeOutreachDraft({ body: 'a'.repeat(500) }, { ...base, variant: 'note' }).body.length).toBe(300);
    expect(n.subject).toBe('');
    expect(() => normalizeOutreachDraft({ body: '  ' }, base)).toThrow();
  });
});

describe('outreach: LLM output validation', () => {
  const base = { channel: 'EMAIL' as const, tone: 'professional' as const, profile };
  const email = (extra = '') =>
    `Hi Rohit,

I am applying for the Backend Engineer role at Globex. At Acme I built REST APIs in TypeScript and tuned PostgreSQL queries, which is close to what your team needs. I also built JobPilot, a job tracker on NestJS and PostgreSQL with Docker based deployment.${extra}

My resume is attached. Would you be open to a short call this week to discuss how I could contribute to the team?

Best regards,
Asha Verma`;

  it('parses fenced / prose-wrapped JSON and rejects garbage', () => {
    const fence = '`'.repeat(3);
    expect(parseOutreachJson(`${fence}json\n{"body":"x"}\n${fence}`)).toEqual({ body: 'x' });
    expect(parseOutreachJson('Sure! {"subject":"s","body":"b"} done')).toEqual({ subject: 's', body: 'b' });
    expect(() => parseOutreachJson('not json')).toThrow('malformed');
  });

  it('accepts a grounded email and rejects invented numbers, tech and placeholders', () => {
    expect(normalizeOutreachDraft({ subject: 'Backend Engineer - TypeScript APIs', body: email() }, base).body).toContain('JobPilot');
    expect(() => normalizeOutreachDraft({ subject: 's', body: email(' I improved latency by 73%.') }, base)).toThrow('73');
    expect(() => normalizeOutreachDraft({ subject: 's', body: email(' I run Kubernetes clusters.') }, base)).toThrow('Kubernetes');
    expect(() => normalizeOutreachDraft({ subject: 's', body: email(' [Company Name] rocks.') }, base)).toThrow('placeholder');
  });

  it('rejects emails that are far too short or long', () => {
    expect(() => normalizeOutreachDraft({ subject: 's', body: 'Hi, please hire me.' }, base)).toThrow('length');
    expect(() => normalizeOutreachDraft({ subject: 's', body: 'word '.repeat(400) }, base)).toThrow('length');
  });

  it('allows numbers that exist in the resume/profile/job context', () => {
    expect(findUngroundedClaims('Cut load time 40% over 2 years', { ...base, resumeText: 'Cut load time by 40%' })).toEqual([]);
    expect(findUngroundedClaims('I scaled to 5000 users', { ...base, context: 'must handle 5000 users' })).toEqual([]);
  });

  it('truncates at a sentence boundary and compacts JSON without breaking it', () => {
    const t = truncateAtSentence('First sentence here. Second sentence is much longer than the limit allows.', 40);
    expect(t).toBe('First sentence here.');
    const big = { projects: Array.from({ length: 30 }, (_, i) => ({ title: `P${i}`, description: 'x'.repeat(500) })) };
    expect(() => JSON.parse(compactJson(big, 3000))).not.toThrow();
    expect(compactJson(big, 3000).length).toBeLessThanOrEqual(3000);
  });

  it('keeps letters intact when sanitizing names (regression for /s+/ bug)', () => {
    const d = buildTemplateOutreach({ ...base, channel: 'LINKEDIN', recruiterName: 'Stripe Sam', company: 'Stripe', roleTitle: 'Senior Software Engineer' });
    expect(d.body).toContain('Senior Software Engineer role at Stripe');
  });
});

describe('outreach: prompt grounding', () => {
  it('puts parsed resume data and the consented chat into the prompt, and omits chat when absent', () => {
    const base = { channel: 'LINKEDIN' as const, tone: 'concise' as const, profile, roleTitle: 'Software Developer Intern' };
    const withAll = buildOutreachPrompt({
      ...base,
      resumeData: { skills: ['Kafka'], projects: [{ title: 'ApplyPilot' }] },
      conversation: [{ from: 'them', text: 'Can you share your resume?' }],
    });
    expect(withAll).toContain('ResumeParsedData (primary source of truth):');
    expect(withAll).toContain('ApplyPilot');
    expect(withAll).toContain('RecentChat');
    expect(withAll).toContain('Can you share your resume?');
    expect(withAll).toContain('Software Developer Intern');

    const without = buildOutreachPrompt(base);
    expect(without).not.toContain('RecentChat');
    expect(without).not.toContain('ResumeParsedData (primary source of truth):');
  });

  it('uses resume skills when the profile has none and names the chosen role', () => {
    const d = buildTemplateOutreach({
      channel: 'LINKEDIN',
      tone: 'concise',
      profile: { ...profile, skills: [], experiences: [], projects: [] } as unknown as CandidateProfileDto,
      resumeData: { skills: ['Python', 'PyTorch'] },
      roleTitle: 'AI/ML Engineer',
      variant: 'note',
    });
    expect(d.body).toContain('AI/ML Engineer');
    expect(d.body).toContain('Python');
  });
});

describe('outreach: OutreachService send guards', () => {
  const build = (opts: { sentToday?: number; duplicate?: boolean } = {}) => {
    const created: Array<Record<string, unknown>> = [];
    const prisma = {
      outreachMessage: {
        count: jest.fn(async () => opts.sentToday ?? 0),
        findFirst: jest.fn(async () => (opts.duplicate ? { sentAt: new Date() } : null)),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          created.push(data);
          return { id: 'm1', ...data };
        }),
      },
      resume: {
        findFirst: jest.fn(async () => ({ fileName: 'cv.pdf', storagePath: 'resumes/cv.pdf', fileType: 'application/pdf' })),
      },
      candidateProfile: { findFirst: jest.fn(async () => ({ fullName: 'Asha Verma' })) },
    };
    const gmail = {
      send: jest.fn(async () => ({ messageId: 'g-1', from: 'asha@gmail.com' })),
      status: jest.fn(async () => ({ connected: true, email: 'asha@gmail.com' })),
    } as unknown as GmailService;
    const storage = { read: jest.fn(async () => Buffer.from('pdf')) };
    const svc = new OutreachService(prisma as never, {} as never, {} as never, gmail, storage as never);
    return { svc, prisma, gmail, created };
  };
  const input = {
    to: 'HR@Acme.com',
    subject: 'Hi',
    body: 'Hello there recruiter',
    attachResume: true,
    allowDuplicate: false,
  };

  it('sends with resume attached and records SENT', async () => {
    const { svc, gmail, created } = build();
    const r = await svc.send('u1', input);
    expect(r.attached).toBe(true);
    expect((gmail.send as jest.Mock).mock.calls[0][1].to).toBe('hr@acme.com');
    expect(created[0]).toMatchObject({ status: 'SENT', recipientEmail: 'hr@acme.com', gmailMessageId: 'g-1' });
  });

  it('blocks invalid email, duplicate recipient, and daily cap', async () => {
    await expect(build().svc.send('u1', { ...input, to: 'nope' })).rejects.toThrow('valid recruiter email');
    await expect(build({ duplicate: true }).svc.send('u1', input)).rejects.toThrow('already emailed');
    await expect(build({ sentToday: 999 }).svc.send('u1', input)).rejects.toThrow('Daily outreach limit');
    const ok = build({ duplicate: true });
    await expect(ok.svc.send('u1', { ...input, allowDuplicate: true })).resolves.toBeTruthy();
  });

  it('records FAILED when Gmail rejects', async () => {
    const { svc, gmail, created } = build();
    (gmail.send as jest.Mock).mockRejectedValueOnce(new Error('boom'));
    await expect(svc.send('u1', input)).rejects.toThrow('boom');
    expect(created[0]).toMatchObject({ status: 'FAILED', error: 'boom' });
  });

  it('test-send mails only the connected Gmail with [TEST] prefix', async () => {
    const { svc, gmail } = build();
    const r = await svc.testSend('u1', { subject: 'Hi', body: 'Hello there recruiter', attachResume: false });
    expect(r.sentTo).toBe('asha@gmail.com');
    expect((gmail.send as jest.Mock).mock.calls[0][1]).toMatchObject({ to: 'asha@gmail.com', subject: '[TEST] Hi' });
  });
});

describe('outreach: instant draft wording', () => {
  const build = (over: Record<string, unknown> = {}, p: Record<string, unknown> = {}) =>
    buildTemplateOutreach({
      channel: 'LINKEDIN',
      tone: 'professional',
      profile: { ...profile, ...p } as unknown as CandidateProfileDto,
      recruiterName: 'Priya Nair',
      company: 'Globex',
      roleTitle: 'Backend Engineer',
      ...over,
    }).body;
  const job = (description: string) => ({ experiences: [{ company: 'Acme', designation: 'SDE Intern', description }], projects: [] });

  it.each([
    ['Built REST APIs in Node.js', { verb: true, text: 'built REST APIs in Node.js' }],
    ['- Successfully reduced build time by 30%.', { verb: true, text: 'reduced build time by 30%' }],
    ['Develop and maintain internal tools', { verb: true, text: 'developed and maintained internal tools' }],
    ['Responsible for the billing service', { verb: true, text: 'was responsible for the billing service' }],
    ['Leading a small support team', { verb: true, text: 'worked on leading a small support team' }],
    ['REST APIs development', { verb: false, text: 'REST APIs development' }],
    ['Distributed systems design', { verb: false, text: 'Distributed systems design' }],
  ])('turns the bullet "%s" into a readable clause', (point, expected) => {
    expect(toClause(point)).toEqual(expected);
  });

  it('uses the bullet that fits the role best, not the first one', () => {
    const b = build({ context: 'PostgreSQL at scale', contextKind: 'JD' }, job('- Attended daily meetings with the team.\n- Tuned PostgreSQL queries, cutting page load by 40%.'));
    expect(b).toContain('where I tuned PostgreSQL queries, cutting page load by 40%.');
    expect(b).not.toContain('meetings');
  });

  it('takes the evidence from the resume when the profile entry has no description', () => {
    const b = build({ resumeData: { experiences: [{ company: 'Acme', designation: 'SDE Intern', description: 'Built a TypeScript billing service.' }] } }, job(''));
    expect(b).toContain('built a TypeScript billing service');
  });

  it('does not find "Go" in "good" or "R" in every word', () => {
    const b = build({ variant: 'note', context: 'A good place to grow. We use PostgreSQL.', contextKind: 'JD' }, { skills: [{ name: 'Go' }, { name: 'R' }, { name: 'PostgreSQL' }], experiences: [], projects: [] });
    expect(b).toContain('I work with PostgreSQL.');
  });

  it('does not claim a post is about a role it never mentions', () => {
    const b = build({ company: undefined, context: 'We need a graphic artist for our festival posters', contextKind: 'POST' });
    expect(b).toContain("I saw your post, and I'm looking for Backend Engineer roles.");
  });

  it.each(['COLD', 'REFERRAL', 'FOLLOW_UP', 'THANK_YOU', 'REPLY'] as const)('%s drafts are complete, grounded and inside every limit', (intent) => {
    const long = { ...profile, experiences: [{ company: 'Acme', designation: 'SDE Intern', description: `Built REST APIs in TypeScript, ${'covering billing and reports, '.repeat(40)}for the ops team.` }] };
    const bank = buildFactBank({ profile: long as never });
    for (const over of [{ variant: 'note' }, { variant: 'note', maxChars: 80 }, { maxChars: 200 }, {}, { channel: 'EMAIL' }]) {
      const params = { channel: 'LINKEDIN', tone: 'professional', profile: long, recruiterName: 'Priya Nair', company: 'Globex', roleTitle: 'Backend Engineer', intent, ...over } as never;
      const { body } = buildTemplateOutreach(params);
      if ((over as { channel?: string }).channel !== 'EMAIL') expect(body.length).toBeLessThanOrEqual(linkedinLimit(params));
      expect(body).not.toMatch(/…|undefined|\.\.|\[[A-Za-z ]+\]/);
      expect(body).toMatch(/[.?]|Asha/);
      expect(checkGrounding(body, bank, { allowNames: ['Globex', 'Backend Engineer', 'Priya', 'Asha Verma'], contextText: String(profile.phone) }).unsupported).toEqual([]);
      expect(checkStyle(body, { checkRhythm: false }).phrases).toEqual([]);
    }
  });
});

const PRIVATE = {
  expectedSalary: '18 LPA',
  noticePeriod: '61 days',
  preferences: {
    personal: { birthday: '1999-04-05' },
    eeo: { ethnicity: 'ETH-SECRET', veteranStatus: 'VET-SECRET', disability: 'DIS-SECRET', gender: 'GEN-SECRET' },
    screening: { salaryMin: 1234567, authorizedToWork: 'yes' },
    search: { minStipend: 7654321 },
    academics: { activeBacklogs: 3, tenthPercent: 91 },
    writing: { voice: 'direct', careerGoal: 'Work on payment systems', bannedPhrases: ['circle back'], sampleWriting: ['Short and to the point.'] },
  },
};
const PRIVATE_RE = /LPA|61 days|1999-04|-SECRET|1234567|7654321|Notice period|Father/i;

describe('outreach: what reaches the model', () => {
  const requirement = '- PostgreSQL query tuning for a payments ledger';
  const longJd = `Backend Engineer\n${'We have offices in many cities and a long company history to tell you about.\n'.repeat(60)}Requirements\n${requirement}\nBenefits\nFree lunch`;
  const resume = {
    id: 'r1',
    fileName: 'asha.pdf',
    profileId: null,
    parsedText: 'Asha Verma\nExpected CTC: 18 LPA\nNotice period: 61 days\nFather\'s name: X',
    parsedData: { skills: ['Kafka'], educations: [], achievements: ['Winner, Smart India Hackathon'], experiences: [{ company: 'Initech', designation: 'Backend Intern', description: 'Moved a PostgreSQL ledger to partitions, cutting report time by 60%.' }] },
  };
  const dm =
    "Hi Rohit,\n\nYour Backend Engineer opening at Globex mentions query tuning for a payments ledger. At Initech I moved a PostgreSQL ledger to partitions, and report time dropped by 60%.\n\nCould I send you my resume, or is someone else handling this role?\n\nAsha";

  const service = (reply: (n: number, prompt: string) => unknown, opts: { resumes?: (where: Record<string, unknown>) => unknown; tailored?: unknown[]; jobs?: unknown[]; plan?: string; draftsToday?: number; key?: boolean } = {}) => {
    const prompts: string[] = [];
    const provider = Object.assign(new MockAIProvider(), {
      providerName: 'fake',
      modelName: 'fake-1',
      generateJson: jest.fn(async ({ prompt }: { prompt: string }) => {
        prompts.push(prompt);
        return { provider: 'fake', model: 'fake-1', data: reply(prompts.length, prompt) };
      }),
      generateOutreach: jest.fn(),
    });
    const prisma = {
      subscription: { findFirst: jest.fn(async () => (opts.plan ? { planCode: opts.plan } : null)) },
      userSetting: {
        findUnique: jest.fn(async () => (opts.key ? { preferences: { aiKeysEnc: { geminiApiKeyEnc: encryptSecret('AIzaTestKey1234567890') } } } : null)),
      },
      aiGeneration: { count: jest.fn(async () => opts.draftsToday ?? 0) },
      resume: {
        findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) => (opts.resumes ? opts.resumes(where) : where.isDefault ? resume : null)),
        findMany: jest.fn(async () => opts.tailored ?? []),
      },
      job: { findMany: jest.fn(async () => opts.jobs ?? []) },
      outreachMessage: { findMany: jest.fn(async () => []) },
      emailTemplate: { findFirst: jest.fn(async () => null) },
    };
    const ai = { getProviderForUser: jest.fn(async () => provider), logGeneration: jest.fn(async () => undefined) };
    const profiles = { getById: jest.fn(async () => ({ ...profile, ...PRIVATE })), list: jest.fn(async () => [{ ...profile, ...PRIVATE }]) };
    return { svc: new OutreachService(prisma as never, ai as never, profiles as never, {} as never, {} as never), prompts, ai, prisma, provider };
  };
  const input = {
    channel: 'LINKEDIN' as const,
    tone: 'professional' as const,
    intent: 'COLD' as const,
    templateMode: 'improve' as const,
    profileId: 'p1',
    recruiterName: 'Rohit Sharma',
    company: 'Globex',
    roleTitle: 'Backend Engineer',
    context: longJd,
    contextKind: 'JD' as const,
  };

  it('counts AI drafts per day and channel, and stops at the plan limit', async () => {
    const reply = () => ({ subject: '', body: dm });
    const ok = service(reply, { plan: 'STARTER', draftsToday: 28 });
    await ok.svc.generate('u1', input);
    expect(ok.ai.logGeneration).toHaveBeenCalledWith(expect.objectContaining({ taskType: 'OUTREACH_LINKEDIN' }));

    const full = service(reply, { plan: 'STARTER', draftsToday: 29 });
    await expect(full.svc.generate('u1', input)).rejects.toThrow('Daily limit of 29 AI LinkedIn messages');
    expect(full.provider.generateJson).not.toHaveBeenCalled();
    // The instant draft uses no AI and keeps working.
    expect((await full.svc.generate('u1', { ...input, instant: true })).instant).toBe(true);

    const pro = service(reply, { plan: 'PRO', draftsToday: 500, key: true });
    await expect(pro.svc.generate('u1', input)).resolves.toMatchObject({ instant: false });
    const max = service(reply, { plan: 'MAX', draftsToday: 10 });
    await expect(max.svc.generate('u1', input)).rejects.toThrow('own AI key');
  });

  it('sends the relevant facts, voice, recruiter and the requirement at the end of a long post, and nothing private', async () => {
    const { svc, prompts } = service(() => ({ body: dm }));
    const r = await svc.generate('u1', input);
    expect(prompts).toHaveLength(1); // a good first draft costs one call: no judge, no repair
    const p = prompts[0];
    expect(p).toContain('Moved a PostgreSQL ledger to partitions, cutting report time by 60%.');
    expect(p.indexOf('Initech')).toBeLessThan(p.indexOf('Zeta') === -1 ? Infinity : p.indexOf('Zeta'));
    expect(p).toContain('"name":"Rohit Sharma","company":"Globex","role":"Backend Engineer"');
    expect(p).toContain(requirement);
    expect(p).not.toContain('Free lunch');
    expect(p).toContain('plain and brisk'); // saved writing voice
    expect(p).toContain('circle back');
    expect(p).toContain('Short and to the point.');
    expect(p).toContain('Work on payment systems');
    expect(p).toContain('Kafka');
    expect(p).not.toMatch(PRIVATE_RE);
    expect(p).not.toContain('asha@example.com');
    expect(r).toMatchObject({ provider: 'fake', instant: false, body: dm, resume: { id: 'r1' } });
  });

  it('keeps private fields out of the legacy prompt as well', () => {
    for (const channel of ['LINKEDIN', 'EMAIL'] as const) {
      const p = buildOutreachPrompt({ ...input, channel, profile: { ...profile, ...PRIVATE } as never, resumeData: resume.parsedData, resumeText: resume.parsedText });
      expect(p).not.toMatch(PRIVATE_RE);
      expect(p).toContain('Initech');
      expect(p).toContain(requirement);
    }
    expect(buildOutreachPrompt({ ...input, profile: { ...profile, ...PRIVATE } as never, resumeText: resume.parsedText })).not.toMatch(PRIVATE_RE);
  });

  it('uses the resume tailored for the same company and role when no job id is known', async () => {
    const tailored = { ...resume, id: 'r9', fileName: 'globex.pdf' };
    const { svc } = service(() => ({ body: dm }), {
      tailored: [{ id: 'r8', jobId: 'j8' }, { id: 'r9', jobId: 'j9' }],
      jobs: [{ id: 'j8', title: 'Sales Manager' }, { id: 'j9', title: 'Senior Backend Engineer' }],
      resumes: (w) => (w.id === 'r9' ? tailored : w.isDefault ? resume : null),
    });
    expect(await svc.generate('u1', input)).toMatchObject({ resume: { id: 'r9' }, grounding: { usedTailoredResume: true } });
  });

  it("prefers the chosen profile's own resume over a default that belongs to another profile", async () => {
    const own = { ...resume, id: 'r2', profileId: 'p1' };
    const { svc } = service(() => ({ body: dm }), { resumes: (w) => (w.isDefault ? { ...resume, profileId: 'p7' } : w.profileId === 'p1' ? own : null) });
    expect((await svc.generate('u1', { ...input, instant: true })).resume?.id).toBe('r2');
  });

  it.each(['LINKEDIN', 'EMAIL'] as const)('instant %s drafts never touch the AI provider', async (channel) => {
    const { svc, ai, prompts } = service(() => ({}));
    const r = await svc.generate('u1', { ...input, channel, instant: true });
    expect(ai.getProviderForUser).not.toHaveBeenCalled();
    expect(prompts).toHaveLength(0);
    expect(r).toMatchObject({ instant: true, usedTemplate: true });
    expect(r.body).toContain('cutting report time by 60%');
    expect(Boolean(r.subject)).toBe(channel === 'EMAIL');
    expect(r.body).not.toMatch(PRIVATE_RE);
  });

  it('reads the database once for the instant and AI drafts of one click, and shares identical AI requests', async () => {
    const { svc, prisma, prompts } = service(() => ({ body: dm }));
    await Promise.all([svc.generate('u1', { ...input, instant: true }), svc.generate('u1', input), svc.generate('u1', input)]);
    expect(prisma.outreachMessage.findMany).toHaveBeenCalledTimes(1);
    expect(prompts).toHaveLength(1);
    await svc.generate('u1', input);
    expect(prompts).toHaveLength(2); // Regenerate still writes a new draft
    await svc.generate('u2', { ...input, instant: true });
    expect(prisma.outreachMessage.findMany).toHaveBeenCalledTimes(2); // never shared between users
  });

  it('repairs an invented sentence in code, without a second call', async () => {
    const { svc, prompts } = service(() => ({ body: dm.replace('\n\nCould', ' I also ran Kubernetes for 5000 users.\n\nCould') }));
    const r = await svc.generate('u1', input);
    expect(prompts).toHaveLength(1);
    expect(r.body).toBe(dm);
  });

  it('retries once with the problem named, then shows the grounded draft', async () => {
    const { svc, prompts, provider } = service(() => ({ body: 'Hi Rohit, I run Kubernetes at Hooli Systems. Can we talk?' }));
    const r = await svc.generate('u1', input);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Fix this:');
    expect(provider.generateOutreach).not.toHaveBeenCalled();
    expect(r).toMatchObject({ instant: true, usedTemplate: true });
    expect(r.body).not.toContain('Kubernetes');
  });

  it('shortens a note that is too long at a sentence, keeping the ask', async () => {
    const long = `Hi Rohit, I'm applying for the Backend Engineer role at Globex. At Initech I moved a PostgreSQL ledger to partitions, cutting report time by 60%. ${'The office there was nice and the people were kind to everyone. '.repeat(2)}Would love to connect.`;
    const { svc, prompts } = service(() => ({ body: long }));
    const r = await svc.generate('u1', { ...input, variant: 'note' });
    expect(prompts).toHaveLength(1);
    expect(r.body.length).toBeLessThanOrEqual(300);
    expect(r.body).toContain('60%');
    expect(r.body).toMatch(/Would love to connect\.$/);
  });
});

describe('outreach: context helpers', () => {
  it('finds the role a post is about', () => {
    expect(roleFromText('We are hiring a Senior Backend Engineer in Pune')).toBe('Senior Backend Engineer');
    expect(roleFromText('Happy Friday everyone!')).toBeUndefined();
  });

  it('digests a one-line page dump by relevance and never cuts a sentence', () => {
    const text = `Backend Engineer at Globex. ${'Our story began long ago in a garage somewhere. '.repeat(120)}You must have PostgreSQL experience.`;
    const d = digestContext(text, 800);
    expect(d.length).toBeLessThanOrEqual(800);
    expect(d).toContain('You must have PostgreSQL experience.');
    expect(d.endsWith('.')).toBe(true);
  });
});

describe('extension: outreach draft requests', () => {
  const req = { channel: 'LINKEDIN' as const, contextKind: 'NONE' as const, roleTitle: 'Backend Engineer' };

  it('shares identical requests, reuses the answer, and expires it', async () => {
    let t = 0;
    let n = 0;
    const send = jest.fn(async () => ({ body: `draft ${(n += 1)}` }));
    const store = createDraftStore(send, 1000, () => t);
    expect(store.peek(req)).toBeUndefined();
    await Promise.all([store.get(req), store.get({ ...req, company: undefined }), store.get(req, { fresh: true })]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.peek(req)).toEqual({ body: 'draft 1' });
    await store.get({ ...req, company: 'Globex' });
    expect(send).toHaveBeenCalledTimes(2);
    await store.get(req, { fresh: true });
    expect(send).toHaveBeenCalledTimes(3);
    t = 1500;
    expect(store.peek(req)).toBeUndefined();
  });

  it('does not remember failures', async () => {
    const send = jest.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ body: 'ok' });
    const store = createDraftStore(send);
    await expect(store.get(req)).rejects.toThrow('offline');
    await expect(store.get(req)).resolves.toEqual({ body: 'ok' });
  });

  it('replies when they wrote last and follows up when the candidate did', () => {
    expect(intentFromChat([])).toBe('COLD');
    expect(intentFromChat([{ from: 'me', text: 'Hi' }, { from: 'them', text: 'Hello' }])).toBe('REPLY');
    expect(intentFromChat([{ from: 'them', text: 'Hello' }, { from: 'me', text: 'Hi' }])).toBe('FOLLOW_UP');
  });
});
