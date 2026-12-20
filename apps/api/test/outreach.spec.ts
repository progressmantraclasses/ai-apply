import type { CandidateProfileDto } from '@applypilot/shared-types';
import {
  buildOutreachPrompt,
  buildTemplateOutreach,
  compactJson,
  findUngroundedClaims,
  MockAIProvider,
  normalizeOutreachDraft,
  parseOutreachJson,
  truncateAtSentence,
} from '../src/ai/ai-provider';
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
