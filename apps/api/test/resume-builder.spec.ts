import JSZip from 'jszip';
import type { CandidateProfileDto, ParsedResumeData } from '@applypilot/shared-types';
import { MockAIProvider, buildResumeExtractPrompt, normalizeParsedResume } from '../src/ai/ai-provider';
import { writeCoverLetter } from '../src/ai/quality/cover-letter-engine';
import { buildFactBank } from '../src/ai/quality/fact-bank';
import { compactJd, jdRequirements, jobKeywords } from '../src/ai/quality/jd-brief';
import { scoreAts } from '../src/resumes/ats-score';
import { buildResumeChecklist, buildSuggestionPrompt, validateSuggestions } from '../src/resumes/resume-advisor';
import { ResumeParserService, mergeAiResume } from '../src/resumes/resume-parser.service';
import { fitResume, pdfPageCount, renderResumeDocx, renderResumePdf, toLatin } from '../src/resumes/resume-render';
import { mergeTailored, tailorResume } from '../src/resumes/resume-tailor';

type Reply = (prompt: string, call: number) => unknown;
function fake(reply: Reply) {
  const prompts: string[] = [];
  const provider = Object.assign(new MockAIProvider(), {
    providerName: 'fake',
    modelName: 'fake-1',
    isConfigured: () => true,
    generateJson: async ({ prompt }: { prompt: string }) => {
      prompts.push(prompt);
      return { provider: 'fake', model: 'fake-1', data: reply(prompt, prompts.length) };
    },
  });
  return { provider, prompts };
}

/** A well-behaved model: returns every entry it was given, built from the source lines. */
const echo = (prompt: string) => {
  const block = prompt.slice(prompt.indexOf('ENTRIES:'));
  const entries: Array<{ id: string; bullets: Array<{ from: number[]; text: string }> }> = [];
  for (const line of block.split('\n')) {
    const head = line.match(/^([ep]\d+) \(/);
    if (head) entries.push({ id: head[1], bullets: [] });
    const src = line.match(/^\s*\[(\d+)\](?: \(from profile\))? (.+)$/);
    if (src && entries.length) entries[entries.length - 1].bullets.push({ from: [Number(src[1])], text: src[2] });
  }
  return { entries };
};

const backendJd = `Northwind is a fintech company. ${'We love our culture and our people. '.repeat(120)}

About us:
${'Northwind was founded in 2010 and has offices in many cities. '.repeat(40)}

Requirements:
- 3+ years building services with Node.js and PostgreSQL
- Docker and CI/CD
- REST APIs used by external partners

Nice to have:
- Kafka
- Redis

Benefits:
- Health insurance, gym and snacks
We are an equal opportunity employer without regard to race, color or religion.`;
const backendJob = { title: 'Backend Engineer', company: 'Northwind', description: backendJd };

const backend: ParsedResumeData = {
  fullName: 'Arjun Rao',
  email: 'arjun@example.com',
  phone: '+91 98765 43210',
  currentDesignation: 'Software Engineer',
  experienceYears: 3,
  summary: 'Software engineer with 3 years of experience in backend services.',
  skills: ['Node', 'postgres', 'Docker', 'React', 'Git', 'Jest'],
  educations: [{ institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'Computer Science', startDate: '2018', endDate: '2022', grade: '8.6 CGPA' }],
  experiences: [
    {
      company: 'Orbit',
      designation: 'Software Engineer',
      startDate: 'Jul 2022',
      isCurrent: true,
      description: 'Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%\nWrote Jest tests for the billing module\nWorked on deployment with Docker',
    },
    { company: 'Pixel Labs', designation: 'Software Engineer', startDate: 'Jan 2022', endDate: 'Jun 2022', description: 'Built 12 React screens for the admin panel' },
  ],
  projects: [{ title: 'Portfolio Site', technologies: ['React'], description: 'Personal website built with React' }],
};
const backendProfile = {
  id: 'p1',
  userId: 'u1',
  fullName: 'Arjun Rao',
  isDefault: true,
  experienceYears: 3,
  expectedSalary: '24 LPA',
  noticePeriod: '60 days',
  preferences: { personal: { birthday: '1999-05-04' }, eeo: { gender: 'Male' }, writing: { voice: 'direct', careerGoal: 'Own a payments service', headline: 'Backend engineer who likes ledgers', sampleWriting: ['I like small, boring systems.'] } },
  skills: [{ name: 'Redis' }, { name: 'Figma' }],
  experiences: [{ company: 'Orbit', designation: 'Software Engineer', description: 'Set up CI/CD pipelines in GitHub Actions for 6 services\nWrote Jest tests for the billing module' }],
  projects: [
    { title: 'LedgerLite', technologies: ['Node.js', 'PostgreSQL', 'Redis'], description: 'Expense tracker REST API with role-based access, used by 30 classmates' },
    { title: 'Garden Diary', technologies: [], description: 'Blog about balcony plants' },
  ],
  achievements: [{ title: 'Winner, Smart India Hackathon', description: 'Built a payments demo' }],
  certifications: [{ name: 'AWS Certified Developer', issuer: 'Amazon' }],
} as unknown as CandidateProfileDto;

describe('job description brief', () => {
  it('keeps requirements that sit behind a long intro, on whole lines, and drops boilerplate', () => {
    const out = compactJd(backendJd, 2500);
    expect(out.length).toBeLessThanOrEqual(2500);
    for (const s of ['Node.js and PostgreSQL', 'REST APIs used by external partners', '- Kafka']) expect(out).toContain(s);
    expect(out).not.toMatch(/equal opportunity|gym/i);
    const source = backendJd.split('\n').flatMap((l) => l.split(/(?<=[.!?;])\s+/)).map((l) => l.trim());
    for (const l of out.split('\n')) expect(source).toContain(l);
    expect(out.match(/We love our culture/g)).toHaveLength(1);
    const req = jdRequirements(backendJd);
    expect(req.must[0]).toContain('3+ years');
    expect(req.nice).toEqual(['Kafka', 'Redis']);
  });

  it('finds the wording of a non-technical job instead of reporting a perfect match on nothing', () => {
    const jd = 'Requirements:\n- Payroll processing for 200 staff\n- Employee onboarding and grievance handling\n- Statutory compliance: PF, ESI\n- Payroll audits';
    const kw = jobKeywords(jd);
    expect(kw.approximate).toBe(true);
    expect(kw.mustHave).toEqual(expect.arrayContaining(['payroll', 'onboarding', 'grievance']));
    const unrelated = scoreAts(backend, jd, 'HR Executive');
    expect(unrelated.keywords.mustHaveMissing).toContain('payroll');
    expect(unrelated.breakdown[0].score).toBeLessThan(20);
  });
});

describe('what reaches the tailoring prompt', () => {
  it('has every resume line, profile-only facts, JD keywords by priority and no private fields', async () => {
    const { provider, prompts } = fake(echo);
    const out = await tailorResume(provider, backend, backendJob, { profile: backendProfile });
    expect(prompts).toHaveLength(1);
    const p = prompts[0];
    for (const line of backend.experiences.flatMap((e) => (e.description ?? '').split('\n'))) expect(p).toContain(line);
    expect(p).toMatch(/\(from profile\) Set up CI\/CD pipelines in GitHub Actions for 6 services/);
    expect(p).toContain('LedgerLite');
    expect(p).toContain('Smart India Hackathon');
    expect(p).toContain('AWS Certified Developer');
    expect(p).toContain('B.Tech, Computer Science, IIT Delhi');
    expect(p).toContain('Total experience (years): 3');
    expect(p).toMatch(/Required keywords the candidate HAS[^\n]*Node\.js[^\n]*PostgreSQL/);
    expect(p).toMatch(/Nice-to-have keywords the candidate HAS[^\n]*Redis/);
    expect(p).toMatch(/LACKS[^\n]*Kafka/);
    expect(p).not.toMatch(/LACKS[^\n]*CI\/CD/);
    expect(p).toContain('REST APIs used by external partners');
    for (const secret of ['24 LPA', '60 days', '1999-05-04', 'Male', 'arjun@example.com', '98765']) expect(p).not.toContain(secret);
    // Relevant profile project and skill are added, irrelevant ones are not.
    expect(out.data.projects?.map((x) => x.title)).toEqual(['LedgerLite', 'Portfolio Site']);
    expect(out.data.skills).toContain('Redis');
    expect(out.data.skills).not.toContain('Figma');
    expect(out.data.skills).not.toContain('Kafka');
    expect(out.ats?.after.keywords.niceMissing).toContain('Kafka');
    expect(out.ats!.after.score).toBeGreaterThan(out.ats!.before.score);
  });
});

describe('line-by-line checks', () => {
  const reply = (bullets: Array<{ from: number[]; text: string }>) => ({ entries: [{ id: 'e0', bullets }] });
  const run = (bullets: Array<{ from: number[]; text: string }>) => mergeTailored(backend, reply(bullets), { job: backendJob });

  it('keeps the good lines and restores only the bad one', () => {
    const r = run([
      { from: [0], text: 'Built an order-sync service in Node.js and PostgreSQL that cut sync latency by 40%' },
      { from: [1], text: 'Wrote Jest tests for the billing module, raising coverage to 95%' },
      { from: [2], text: 'Containerised deployments with Docker' },
    ]);
    const lines = r.data.experiences[0].description!.split('\n');
    expect(lines).toEqual(['Built an order-sync service in Node.js and PostgreSQL that cut sync latency by 40%', 'Wrote Jest tests for the billing module', 'Containerised deployments with Docker']);
    expect(r.rejected).toEqual(['experience:Orbit']);
  });

  it.each([
    ['a tool from another job', 'Built the order-sync service in Node.js, PostgreSQL and React, cutting sync latency by 40%'],
    ['a number from another job', 'Built 12 order-sync services in Node.js and PostgreSQL, cutting sync latency by 40%'],
    ['a team size in words', 'Built the order-sync service with eight engineers, cutting sync latency by 40%'],
    ['raised seniority', 'Served as principal engineer for the order-sync service, cutting sync latency by 40%'],
    ['a lost metric', 'Built the order-sync service in Node.js and PostgreSQL'],
    ['a JD keyword without support', 'Built REST APIs for order sync in Node.js, cutting sync latency by 40%'],
  ])('rejects %s', (_name, text) => {
    const r = run([{ from: [0], text }]);
    expect(r.rejected).toEqual(['experience:Orbit']);
    expect(r.data.experiences[0].description).toBe(backend.experiences[0].description);
  });

  it('removes an outcome the source never states, without a model call', () => {
    const r = run([{ from: [1], text: 'Wrote automated Jest tests for the billing module, improving overall reliability' }]);
    expect(r.rejected).toEqual([]);
    expect(r.data.experiences[0].description).toContain('Wrote automated Jest tests for the billing module\n');
    expect(r.data.experiences[0].description).not.toContain('reliability');
    // Lines with proof that the rewrite left out come back.
    expect(r.data.experiences[0].description).toContain('40%');
  });

  it('drops duplicate bullets', () => {
    const r = run([
      { from: [0], text: 'Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%' },
      { from: [0], text: 'Built order-sync service in PostgreSQL and Node.js, cutting sync latency by 40%' },
    ]);
    expect(r.data.experiences[0].description!.match(/40%/g)).toHaveLength(1);
  });

  it('repairs only the failing line in one small second call', async () => {
    const { provider, prompts } = fake((_p, call) =>
      call === 1
        ? reply([
            { from: [0], text: 'Built an order-sync service in Node.js and PostgreSQL that cut sync latency by 40%' },
            { from: [2], text: 'Deployed services on Kubernetes with Docker' },
          ])
        : { fixes: [{ id: 'e0b1', text: 'Deployed services with Docker' }] },
    );
    const out = await tailorResume(provider, backend, backendJob);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('Deployed services on Kubernetes');
    expect(prompts[1]).not.toContain('order-sync');
    expect(prompts[1].length).toBeLessThan(prompts[0].length / 3);
    expect(out.rejected).toEqual([]);
    expect(out.data.experiences[0].description).toContain('Deployed services with Docker');
  });

  it('keeps the good part when the repair call fails, and fails cleanly when there is no usable reply', async () => {
    const { provider } = fake((_p, call) => {
      if (call > 1) throw new Error('rate limit');
      return reply([
        { from: [0], text: 'Built an order-sync service in Node.js and PostgreSQL that cut sync latency by 40%' },
        { from: [2], text: 'Deployed on Kubernetes' },
      ]);
    });
    const out = await tailorResume(provider, backend, backendJob);
    expect(out.data.experiences[0].description).toContain('that cut sync latency by 40%');
    expect(out.data.experiences[0].description).toContain('Worked on deployment with Docker');
    await expect(tailorResume(fake(() => ({ nothing: true })).provider, backend, backendJob)).rejects.toThrow(/no usable/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Synthetic candidates

const fresher: ParsedResumeData = {
  fullName: 'Meera Nair',
  email: 'meera@example.com',
  phone: '+91 90000 11111',
  skills: ['Python', 'React', 'SQL'],
  experiences: [],
  educations: [{ institution: 'NIT Calicut', degree: 'B.Tech', fieldOfStudy: 'Information Technology', startDate: '2022', endDate: '2026' }],
  projects: [
    { title: 'Bus Tracker', technologies: ['React'], description: 'Live bus map for the campus\nUsed by 400 students' },
    { title: 'Attendance API', technologies: ['Python', 'SQL'], description: 'REST API that stores attendance for 9 classes' },
  ],
};
const hr: ParsedResumeData = {
  fullName: 'Kavita Joshi',
  email: 'kavita@example.com',
  phone: '+91 90000 22222',
  currentDesignation: 'HR Executive',
  skills: ['Payroll', 'Onboarding', 'Excel', 'Tally', 'Employee Relations', 'Statutory Compliance'],
  experiences: [
    { company: 'Sunrise Hotels', designation: 'HR Executive', startDate: 'Mar 2021', isCurrent: true, description: 'Processed monthly payroll for 220 staff\nHandled onboarding of 60 new joiners a year\nResolved grievances with department heads' },
    { company: 'Metro Retail', designation: 'HR Trainee', startDate: 'Jun 2020', endDate: 'Feb 2021', description: 'Maintained PF and ESI records in Excel' },
  ],
  educations: [{ institution: 'Pune University', degree: 'MBA', fieldOfStudy: 'Human Resources', startDate: '2018', endDate: '2020' }],
  certifications: ['SHRM-CP'],
};
const senior: ParsedResumeData = {
  fullName: 'Łukasz Żółć',
  email: 'l@example.com',
  phone: '+48 600 100 200',
  currentDesignation: 'Senior Engineer',
  summary: 'Senior engineer with 15 years of experience in backend systems.',
  skills: ['Java', 'Kafka', 'PostgreSQL', 'AWS', 'Docker', 'Kubernetes'],
  experiences: Array.from({ length: 9 }, (_, i) => ({
    company: `Company ${String.fromCharCode(65 + i)}`,
    designation: i < 3 ? 'Senior Engineer' : 'Engineer',
    startDate: `${2022 - i}`,
    endDate: `${2023 - i}`,
    description: Array.from({ length: 9 }, (_, j) => `Built module ${j + 1} of the settlement platform in Java and PostgreSQL for region ${String.fromCharCode(65 + i)}, processing ${(i + 1) * 1000 + j} files a day across several internal teams`).join('\n'),
  })),
  educations: [{ institution: 'Politechnika', degree: 'MSc', startDate: '2003', endDate: '2008' }],
  projects: [{ title: 'Open Ledger', technologies: ['Java'], description: 'Open source ledger library with 900 stars' }],
};
const hrJob = { title: 'HR Executive', company: 'Bluebell', description: 'Requirements:\n- Payroll processing and statutory compliance\n- Onboarding of new employees\n- Grievance handling\n- Recruitment drives' };

describe.each([
  ['fresher with projects only', fresher, { ...backendJob, title: 'Graduate Engineer' }],
  ['backend, 3 years', backend, backendJob],
  ['HR executive', hr, hrJob],
  ['long senior resume', senior, backendJob],
])('synthetic candidate: %s', (_name, data, job) => {
  it('keeps every job, date, project, school and number, fits two pages, and scores on one basis', async () => {
    const { provider, prompts } = fake((p) => ({ ...echo(p) }));
    const out = await tailorResume(provider, data, job);
    expect(out.rejected).toEqual([]);
    const ids = (d: ParsedResumeData) => d.experiences.map((e) => [e.company, e.designation, e.startDate, e.endDate, e.isCurrent]);
    expect(ids(out.data)).toEqual(ids(data));
    expect(out.data.educations).toEqual(data.educations);
    expect([...(out.data.projects ?? [])].map((p) => p.title).sort()).toEqual([...(data.projects ?? [])].map((p) => p.title).sort());
    expect(out.data.certifications).toEqual(data.certifications);
    expect(out.data.experiences.every((e) => e.description)).toBe(true);
    const pdf = renderResumePdf(out.data, { maxPages: 2, preferFewerPages: true });
    expect(pdfPageCount(pdf)).toBeLessThanOrEqual(2);
    // Nothing the model was given had been shortened.
    const all = prompts.join('\n');
    for (const e of data.experiences) for (const line of (e.description ?? '').split('\n')) expect(all).toContain(line);
    // The reported "after" score is the score of exactly what was saved.
    expect(out.ats!.after).toEqual(scoreAts(out.data, job.description, job.title));
  });
});

describe('long resumes', () => {
  it('are split into parallel calls instead of being cut', async () => {
    let active = 0;
    let peak = 0;
    const { provider, prompts } = fake(() => ({}));
    Object.assign(provider, {
      generateJson: async ({ prompt }: { prompt: string }) => {
        prompts.push(prompt);
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 20));
        active -= 1;
        return { provider: 'fake', model: 'fake-1', data: echo(prompt) };
      },
    });
    const out = await tailorResume(provider, senior, backendJob);
    expect(prompts.length).toBeGreaterThan(1);
    expect(peak).toBe(prompts.length);
    expect(prompts.filter((p) => p.includes('"summary": string'))).toHaveLength(1);
    expect(out.changes.some((c) => c.section === 'length')).toBe(true);
  });
});

describe('PDF text', () => {
  it('prints names from other alphabets as readable letters, never "?"', () => {
    expect(toLatin('Łukasz Żółć')).toBe('Lukasz Zólc');
    expect(toLatin('José Müller')).toBe('José Müller');
    expect(toLatin('राम कुमार')).toBe('Ram Kumar');
    expect(toLatin('Дмитрий Иванов')).toBe('Dmitriy Ivanov');
    expect(toLatin('Saved ₹5 lakh → 3 teams')).toBe('Saved Rs 5 lakh -> 3 teams');
    for (const n of ['தமிழ் செல்வன்', 'শ্রেয়া ঘোষ', 'Ελένη Παππά', 'Nguyễn Văn Đạt']) expect(toLatin(n)).toMatch(/^[\x20-\xff]+$/);
    for (const n of ['தமிழ் செல்வன்', 'শ্রেয়া ঘোষ', 'Ελένη Παππά', 'Nguyễn Văn Đạt']) expect(toLatin(n)).not.toContain('?');
  });

  it('round-trips through the PDF and DOCX readers with every bullet', async () => {
    const parser = new ResumeParserService();
    const pdfText = await parser.extractText(renderResumePdf(backend), 'pdf');
    for (const s of ['Arjun Rao', 'Orbit', 'cutting sync latency by 40%', 'IIT Delhi']) expect(pdfText.replace(/\s+/g, ' ')).toContain(s);
    const docxText = await parser.extractText(await renderResumeDocx(backend), 'docx');
    const parsed = parser.parseStructuredText(docxText);
    expect(parsed.experiences.map((e) => e.company)).toEqual(['Orbit', 'Pixel Labs']);
    expect(parsed.experiences[0].description?.split('\n')).toHaveLength(3);
  });

  it('never drops a job, project or date when trimming to one page', () => {
    const fit = fitResume(senior, { maxPages: 1 });
    expect(fit.data.experiences.map((e) => e.company)).toEqual(senior.experiences.map((e) => e.company));
    expect(fit.data.experiences.every((e) => (e.description ?? '').length > 0)).toBe(true);
    expect(fit.pages).toBeLessThanOrEqual(2);
  });
});

describe('resume parsing', () => {
  const parser = new ResumeParserService();
  const messy = [
    'Rohan Das',
    'rohan@example.com | +91 90000 33333',
    'Skills: Tally, GST Filing, Excel',
    'PROFILE SUMMARY',
    'Accountant with 4 years of experience in GST filing and audits.',
    'WORK EXPERIENCE',
    'Accountant at Verma & Sons   Apr 2021 – Present',
    '• Prepared monthly GST returns for 35 clients and reconciled the purchase register with supplier',
    'statements before every filing',
    '• Closed the books for 3 entities',
    'Junior Accountant at Lotus Traders   Jan 2020 – Mar 2021',
    '• Recorded vendor invoices in Tally',
    'CERTIFICATIONS',
    '• Tally Certified Professional',
    'ACHIEVEMENTS',
    '• Employee of the Year 2022',
    'EDUCATION',
    'Delhi University',
    'B.Com | 2016 – 2019',
  ].join('\n');

  it('keeps wrapped bullets, listed skills of any field, the real summary, certificates and awards', () => {
    const r = parser.parseStructuredText(messy);
    expect(r.summary).toBe('Accountant with 4 years of experience in GST filing and audits.');
    expect(r.skills).toEqual(expect.arrayContaining(['Tally', 'GST Filing', 'Excel']));
    expect(r.experiences).toHaveLength(2);
    expect(r.experiences[0].description).toBe('Prepared monthly GST returns for 35 clients and reconciled the purchase register with supplier statements before every filing\nClosed the books for 3 entities');
    expect(r.certifications).toEqual(['Tally Certified Professional']);
    expect(r.achievements).toEqual(['Employee of the Year 2022']);
  });

  it('never stores the name and contact line as the summary', () => {
    expect(parser.parseStructuredText('Rohan Das\nrohan@example.com | +91 90000 33333\nEDUCATION\nDelhi University').summary).toBeUndefined();
  });

  it('gives two jobs with the same title their own dates', () => {
    const ai = normalizeParsedResume({ experiences: [{ company: 'Lotus Traders', designation: 'Accountant' }] });
    expect(mergeAiResume(parser.parseStructuredText(messy), ai, messy).experiences[0]).toMatchObject({ startDate: 'Jan 2020', endDate: 'Mar 2021' });
  });

  it('asks the model for complete bullets, summary and awards, keeps them, and drops what is not in the text', () => {
    const prompt = buildResumeExtractPrompt(messy);
    expect(prompt).toMatch(/copy EVERY bullet/);
    expect(prompt).toContain('B.Com | 2016 – 2019');
    const ai = normalizeParsedResume({
      summary: 'Accountant with 4 years of experience in GST filing and audits.',
      experiences: [{ company: 'Verma & Sons', designation: 'Accountant', startDate: '2021-04', endDate: 'Present', description: 'Handled GST.' }],
      certifications: ['Tally Certified Professional', 'Chartered Financial Analyst'],
      achievements: ['Employee of the Year 2022'],
    });
    const merged = mergeAiResume(parser.parseStructuredText(messy), ai, messy);
    expect(merged.certifications).toEqual(['Tally Certified Professional']);
    expect(merged.achievements).toEqual(['Employee of the Year 2022']);
    expect(merged.experiences[0].description).toContain('35 clients'); // the shortened version is replaced by the real bullets
  });

  it('reads bullets out of a Word file', async () => {
    const zip = await JSZip.loadAsync(await renderResumeDocx(hr));
    expect(zip.file('word/document.xml')).toBeTruthy();
    const r = parser.parseStructuredText(await parser.extractText(await renderResumeDocx(hr), 'docx'));
    expect(r.experiences[0].description).toContain('220 staff');
  });
});

describe('suggestions', () => {
  it('sees the whole resume, profile-only facts and prioritised keywords, without contact details', () => {
    const p = buildSuggestionPrompt(backend, buildResumeChecklist(backend, backendJd), { title: 'Backend Engineer', company: 'Northwind', description: backendJd }, backendProfile);
    expect(p).toContain('Personal website built with React');
    expect(p).toContain('LedgerLite');
    expect(p).toContain('REST APIs used by external partners');
    for (const s of ['arjun@example.com', '98765', '24 LPA', '60 days']) expect(p).not.toContain(s);
    const long = buildSuggestionPrompt(senior, buildResumeChecklist(senior));
    expect(long).toContain('region I, processing 9008 files');
  });

  it('drops suggestions that state a number the candidate never gave', () => {
    const v = validateSuggestions(
      { summarySuggestion: 'Engineer who scaled systems to 5M users.', experienceBullets: [{ forRole: 'Orbit', bullet: 'Cut latency by 90%' }, { forRole: 'Orbit', bullet: 'Cut build time by <X>% with Docker' }] },
      backend,
    );
    expect(v.summarySuggestion).toBeNull();
    expect(v.experienceBullets.map((b) => b.bullet)).toEqual(['Cut build time by <X>% with Docker']);
  });
});

describe('cover letter prompt', () => {
  it('carries late JD requirements, the writing profile and distinct facts, and needs one call when checks pass', async () => {
    const letter = [
      'The Backend Engineer opening at Northwind caught my eye because partners build on your REST APIs, so a small mistake travels far. That is the kind of system I like working on, and it is close to what I have been doing since college in one form or another.',
      'At Orbit I built the order-sync service in Node.js and PostgreSQL. It cut sync latency by 40%, which mattered because shop owners were looking at stale orders. I also deploy our services with Docker, and I write Jest tests for the billing module so that a change on Friday does not become a call on Saturday.',
      'Outside work I built LedgerLite, an expense tracker REST API with role-based access. Thirty classmates were on it at one point. Keeping balances right for real people taught me more about careful data modelling than any course did, and I would bring that habit to your partner-facing services from the first week.',
      'I would be happy to walk you through the order-sync design, what went wrong in the first version, and what I changed after that. A short call any day next week works for me.',
    ];
    const { provider, prompts } = fake(() => ({ paragraphs: letter }));
    const out = await writeCoverLetter(
      { company: 'Northwind', jobTitle: 'Backend Engineer', jobDescription: backendJd },
      { provider, bank: buildFactBank({ profile: { ...backendProfile, projects: [{ title: 'LedgerLite', technologies: ['Node.js'], description: 'Expense tracker REST API with role-based access, used by 30 classmates' }] } as never, resumeData: backend }), profile: backendProfile, useJudge: false },
    );
    expect(out?.quality.passed).toBe(true);
    expect(prompts).toHaveLength(1);
    const p = prompts[0];
    for (const s of ['REST APIs used by external partners', 'Own a payments service', 'Backend engineer who likes ledgers', 'small, boring systems', 'order-sync', 'LedgerLite']) expect(p).toContain(s);
    for (const s of ['24 LPA', '60 days', '1999-05-04', 'arjun@example.com']) expect(p).not.toContain(s);
    expect(p.slice(p.indexOf('FACTS (each')).match(/Wrote Jest tests for the billing module/g) ?? []).toHaveLength(1);
  });
});

describe('speed of the parts without a model', () => {
  it('stays far below 250 ms', async () => {
    const parser = new ResumeParserService();
    const time = async (fn: () => unknown) => {
      await fn();
      const t = performance.now();
      for (let i = 0; i < 5; i += 1) await fn();
      return (performance.now() - t) / 5;
    };
    const result = {
      atsScore: await time(() => scoreAts(senior, backendJd, 'Backend Engineer')),
      checklist: await time(() => buildResumeChecklist(senior, backendJd)),
      pdf: await time(() => renderResumePdf(senior)),
      pdfFit: await time(() => fitResume(senior, { maxPages: 2 })),
      docx: await time(() => renderResumeDocx(senior)),
      parseText: await time(() => parser.parseStructuredText(senior.experiences.map((e) => `${e.designation} at ${e.company} ${e.startDate} - ${e.endDate}\n${e.description}`).join('\n'))),
      tailorNonLlm: await time(() => tailorResume(fake(echo).provider, senior, backendJob, { profile: backendProfile })),
    };
    console.log(JSON.stringify(result));
    for (const v of Object.values(result)) expect(v).toBeLessThan(250);
  });
});

describe('PDF layout', () => {
  /** One-page PDF with text at exact positions, written row by row across both columns. */
  const pdfOf = (cells: Array<[number, number, string]>): Buffer => {
    const stream = cells.map(([x, y, t]) => `BT /F1 10 Tf ${x} ${y} Td (${t}) Tj ET`).join('\n');
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [5 0 R] /Count 1 >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>',
    ];
    let out = '%PDF-1.4\n';
    const at = objs.map((o, i) => {
      const pos = out.length;
      out += `${i + 1} 0 obj\n${o}\nendobj\n`;
      return pos;
    });
    const xref = out.length;
    out += `xref\n0 6\n0000000000 65535 f \n${at.map((a) => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  };

  it('reads a two-column resume column by column', async () => {
    const left = ['CONTACT', 'neha@example.com', 'Pune', 'SKILLS', 'Figma', 'Sketch', 'User Research', 'EDUCATION', 'NID School', '2015 - 2019'];
    const right = ['EXPERIENCE', 'Product Designer at Kite Labs', 'Jan 2021 - Present', '- Designed the onboarding flow for 3 apps', '- Ran 20 user interviews', 'UX Intern at Fold', 'Jun 2020 - Dec 2020', '- Prepared wireframes', 'PROJECTS', 'Transit App'];
    const cells: Array<[number, number, string]> = [[40, 800, 'Neha Kulkarni, Senior Product Designer working on mobile apps and design systems for banks']];
    left.forEach((l, i) => cells.push([40, 760 - i * 20, l], [230, 760 - i * 20, right[i]]));
    const parser = new ResumeParserService();
    const text = await parser.extractText(pdfOf(cells), 'pdf');
    expect(text.indexOf('NID School')).toBeLessThan(text.indexOf('EXPERIENCE'));
    const r = parser.parseStructuredText(text);
    expect(r.experiences.map((e) => e.company)).toEqual(['Kite Labs', 'Fold']);
    expect(r.experiences[0].description).toBe('Designed the onboarding flow for 3 apps\nRan 20 user interviews');
    expect(r.skills).toEqual(expect.arrayContaining(['Figma', 'User Research']));
  });

  it('keeps right-aligned dates on their line, with a space', async () => {
    const text = await new ResumeParserService().extractText(renderResumePdf(senior), 'pdf');
    expect(text).toMatch(/Senior Engineer, Company A\s+2022 - 2023/);
  });
});
