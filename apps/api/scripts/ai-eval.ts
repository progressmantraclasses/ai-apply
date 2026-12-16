/**
 * Quality eval for the writing engines against a REAL model. Not part of `npm test` (it costs tokens).
 *
 *   GEMINI_API_KEY=... npm run eval:ai            # all cases
 *   GEMINI_API_KEY=... npm run eval:ai -- --only=cover
 *
 * For every (candidate x job) case it writes an answer, an email, a cover letter and a tailored resume, then reports
 * the hard metrics we ship against: groundedness (must be 0 violations), banned phrases, length compliance and the
 * ATS delta. Exit code 1 when any hard check fails, so it can gate a release.
 */
import type { CandidateProfileDto, ParsedResumeData } from '@applypilot/shared-types';
import { FallbackAIProvider, GeminiAIProvider, GroqAIProvider, MockAIProvider, OpenAICompatibleProvider } from '../src/ai/ai-provider';
import { answerQuestion } from '../src/ai/quality/answer-engine';
import { writeCoverLetter } from '../src/ai/quality/cover-letter-engine';
import { writeOutreach } from '../src/ai/quality/email-engine';
import { buildFactBank } from '../src/ai/quality/fact-bank';
import { checkGrounding } from '../src/ai/quality/grounding';
import { checkStyle } from '../src/ai/quality/humanizer';
import { words } from '../src/ai/quality/pipeline';
import { tailorResume } from '../src/resumes/resume-tailor';

const candidates: Array<{ name: string; profile: CandidateProfileDto; resume: ParsedResumeData }> = [
  {
    name: 'mid-level backend',
    profile: {
      id: 'e1', userId: 'e', fullName: 'Arjun Rao', email: 'arjun@example.com', experienceYears: 3, isDefault: true, currentDesignation: 'Backend Engineer',
      skills: [{ name: 'Node.js' }, { name: 'PostgreSQL' }, { name: 'Docker' }, { name: 'Redis' }],
      experiences: [{ company: 'Orbit', designation: 'Software Engineer', isCurrent: true, startDate: '2022-07', description: '- Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.\n- Containerised deployments with Docker.\n- Mentored two interns.' }],
      projects: [{ title: 'LedgerLite', description: 'Expense tracker API with role-based access.', technologies: ['Node.js', 'Redis'] }],
      preferences: { writing: { voice: 'friendly' }, screening: { requiresSponsorship: 'no', authorizedToWork: 'yes' } },
    } as unknown as CandidateProfileDto,
    resume: {
      fullName: 'Arjun Rao', email: 'arjun@example.com', phone: '+91 98765 43210', skills: ['Node.js', 'PostgreSQL', 'Docker', 'Redis'],
      summary: 'Backend engineer with three years of experience building APIs.',
      educations: [{ institution: 'IIT Delhi', degree: 'B.Tech', fieldOfStudy: 'Computer Science' }],
      experiences: [{ company: 'Orbit', designation: 'Software Engineer', startDate: '2022-07', isCurrent: true, description: 'Built the order-sync service in Node.js and PostgreSQL, cutting sync latency by 40%.\nContainerised deployments with Docker.\nMentored two interns.' }],
      projects: [{ title: 'LedgerLite', technologies: ['Node.js', 'Redis'], description: 'Expense tracker API with role-based access.' }],
    },
  },
  {
    name: 'fresher full-stack',
    profile: {
      id: 'e2', userId: 'e', fullName: 'Meera Nair', email: 'meera@example.com', experienceYears: 0, isDefault: true, currentDesignation: 'Software Developer Intern',
      skills: [{ name: 'React' }, { name: 'TypeScript' }, { name: 'Python' }],
      experiences: [{ company: 'Acme Labs', designation: 'Software Developer Intern', startDate: '2025-06', endDate: '2025-08', description: 'Built a React dashboard used by 300 staff.\nWrote Jest tests for the reporting module.' }],
      projects: [{ title: 'StudyBuddy', description: 'Flashcard web app with spaced repetition, built with React and TypeScript.', technologies: ['React', 'TypeScript'] }],
    } as unknown as CandidateProfileDto,
    resume: {
      fullName: 'Meera Nair', skills: ['React', 'TypeScript', 'Python'], summary: '', educations: [{ institution: 'NIT Calicut', degree: 'B.Tech', fieldOfStudy: 'Computer Science' }],
      experiences: [{ company: 'Acme Labs', designation: 'Software Developer Intern', startDate: '2025-06', endDate: '2025-08', description: 'Built a React dashboard used by 300 staff.\nWrote Jest tests for the reporting module.' }],
      projects: [{ title: 'StudyBuddy', technologies: ['React', 'TypeScript'], description: 'Flashcard web app with spaced repetition, built with React and TypeScript.' }],
    },
  },
];

const jobs = [
  { company: 'Northwind', title: 'Backend Engineer', description: 'Northwind builds payments APIs for small shops.\nRequirements:\n- Node.js and PostgreSQL\n- Docker\n- REST APIs\n\nNice to have:\n- Kafka' },
  { company: 'Lumen', title: 'Frontend Developer', description: 'Lumen makes accessible learning tools.\nRequirements:\n- React and TypeScript\n- Testing with Jest\n\nNice to have:\n- GraphQL' },
];

function provider() {
  const chain = [
    new GeminiAIProvider(process.env.GEMINI_API_KEY || ''),
    new GroqAIProvider(process.env.GROQ_API_KEY || ''),
    new OpenAICompatibleProvider(process.env.OPENAI_API_KEY || '', process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1', 'openai'),
    new MockAIProvider(),
  ];
  return new FallbackAIProvider(chain);
}

async function main() {
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
  const ai = provider();
  if (!ai.isConfigured() || ai.providerName === 'mock') {
    console.error('No AI key found (GEMINI_API_KEY / GROQ_API_KEY / OPENAI_API_KEY). Nothing to evaluate.');
    process.exit(2);
  }
  console.log(`Provider: ${ai.providerName} / ${ai.modelName}\n`);
  let hardFails = 0;
  let noOutput = 0;
  const rows: string[] = [];
  const record = (label: string, text: string | null, bank: ReturnType<typeof buildFactBank>, names: string[], ctx?: string) => {
    if (!text) {
      // An engine that cannot answer at all is a failure of this eval (it also hides provider outages).
      noOutput++;
      rows.push(`${label.padEnd(46)} NO OUTPUT`);
      return;
    }
    const g = checkGrounding(text, bank, { allowNames: names, contextText: ctx });
    const s = checkStyle(text);
    const bad = g.issues.filter((i) => i.severity === 'error');
    if (bad.length) hardFails++;
    rows.push(`${label.padEnd(46)} words=${String(words(text)).padStart(3)} grounding=${bad.length ? `FAIL(${bad.map((b) => b.text).join('|')})` : 'ok'} style=${s.ok ? 'ok' : [...s.phrases, ...s.structure].join('|')}`);
  };

  for (const c of candidates) {
    const bank = buildFactBank({ profile: c.profile, resumeData: c.resume });
    for (const j of jobs) {
      const tag = `${c.name} x ${j.company}`;
      const names = [j.company, j.title, c.profile.fullName];
      const ctx = { provider: ai, bank, profile: c.profile, job: { title: j.title, company: j.company, description: j.description }, useJudge: false };

      if (!only || only === 'answer') {
        const a = await answerQuestion({ label: `Why do you want to work at ${j.company}?`, fieldType: 'textarea' }, ctx).catch(() => null);
        record(`[answer] ${tag}`, a?.answer ?? null, bank, names, j.description);
      }
      if (!only || only === 'email') {
        const e = await writeOutreach({ channel: 'EMAIL', intent: 'COLD', recruiterName: 'Priya Shah', company: j.company, roleTitle: j.title, context: j.description, contextKind: 'JD' }, { provider: ai, bank, profile: c.profile }).catch(() => null);
        record(`[email] ${tag}`, e?.body ?? null, bank, [...names, 'Priya Shah', 'Priya'], j.description);
      }
      if (!only || only === 'cover') {
        const l = await writeCoverLetter({ company: j.company, jobTitle: j.title, jobDescription: j.description }, { provider: ai, bank, profile: c.profile }).catch(() => null);
        record(`[cover letter] ${tag}`, l?.text ?? null, bank, names, j.description);
      }
      if (!only || only === 'resume') {
        const t = await tailorResume(ai, c.resume, { title: j.title, company: j.company, description: j.description }, { profile: c.profile }).catch(() => null);
        if (!t) noOutput++;
        rows.push(t ? `${`[resume] ${tag}`.padEnd(46)} ATS ${t.ats!.before.score} -> ${t.ats!.after.score}  rejected=${t.rejected.length}` : `${`[resume] ${tag}`.padEnd(46)} NO OUTPUT`);
        if (t && t.ats!.after.score < t.ats!.before.score) hardFails++;
      }
    }
  }
  console.log(rows.join('\n'));
  const ok = hardFails === 0 && noOutput === 0;
  console.log(`\n${ok ? 'PASS' : `FAIL: ${hardFails} hard check(s) failed, ${noOutput} case(s) produced no output (provider down/quota, or the engine refused)`}`);
  process.exit(ok ? 0 : 1);
}

void main();
