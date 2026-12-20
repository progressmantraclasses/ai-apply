/**
 * Outreach engine v2 (email + LinkedIn): intent-aware drafts that use the candidate's own facts and voice, and a
 * template mode that keeps the user's wording and only makes it clearer and more specific.
 */
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { sanitizeUntrusted, wrapUntrusted } from '../../common/ai-guard';
import { type AIProvider, linkedinLimit } from '../ai-provider';
import { type FactBank, rankFacts, renderFacts, renderIdentity, tokenize } from './fact-bank';
import { checkGrounding } from './grounding';
import { autoClean, checkStyle, styleCritique, styleGuide } from './humanizer';
import { judgeText } from './judge';
import { TASK_CONFIG, parseJsonLoose, runQualityLoop, words } from './pipeline';
import { extractJdKeywords } from './skills';

export type EmailIntent = 'COLD' | 'REFERRAL' | 'FOLLOW_UP' | 'THANK_YOU' | 'REPLY';

export interface OutreachInput {
  channel: 'EMAIL' | 'LINKEDIN';
  intent: EmailIntent;
  recruiterName?: string;
  company?: string;
  roleTitle?: string;
  /** Untrusted JD / post text, already sanitized by the caller or sanitized here. */
  context?: string;
  contextKind: 'JD' | 'POST' | 'NONE';
  senderNote?: string;
  conversation?: Array<{ from: 'me' | 'them'; text: string }>;
  variant?: 'dm' | 'note';
  maxChars?: number;
  /** The user's own wording. `asis` only fills variables; `improve` rewrites for clarity and specificity. */
  template?: { subject?: string; body: string; mode: 'asis' | 'improve' };
  /** Bodies of recent messages, to avoid repeating the same opener. */
  recentMessages?: string[];
}

export interface OutreachOutput {
  subject: string;
  subjectOptions: string[];
  body: string;
  mode: 'generated' | 'template-filled' | 'template-improved';
  /** Template improve mode: what changed, sentence by sentence. */
  changes?: Array<{ type: 'added' | 'removed'; text: string }>;
  /** Claims in the user's own template that are not in their profile/resume (kept, but flagged). */
  userClaimWarnings?: string[];
  quality: { attempts: number; passed: boolean; issues: string[]; score?: number };
}

export interface OutreachEngineContext {
  provider: AIProvider;
  bank: FactBank;
  profile: CandidateProfileDto;
  useJudge?: boolean;
}

const INTENT_GUIDE: Record<EmailIntent, string> = {
  COLD: 'First contact. Say why this role/company, ONE relevant real experience and ONE relevant real project with concrete detail, mention the resume is attached (email), and end with one low-pressure ask.',
  REFERRAL: 'Asking for a referral or an intro. Respect their time: say what you are applying for, give one line of relevant proof, make it easy to say yes or no, offer to send a two-line blurb they can forward.',
  FOLLOW_UP: 'Follow-up to an earlier message or application with no reply yet. Short and polite, add ONE new useful detail (a relevant real achievement), restate the ask lightly. No guilt-tripping.',
  THANK_YOU: 'Thank-you after an interview or call. Thank them for something specific ONLY if the context or chat provides it (never invent details of the conversation), reinforce fit in one sentence, and say you are keen to continue.',
  REPLY: 'Reply to the latest message in RecentChat. Answer what they asked first, then add at most one relevant fact. Keep it short and natural.',
};

const EMAIL_WORDS: Record<EmailIntent, [number, number]> = {
  COLD: [60, 140],
  REFERRAL: [60, 135],
  FOLLOW_UP: [30, 85],
  THANK_YOU: [40, 100],
  REPLY: [25, 120],
};

const firstNameOf = (n?: string) => (n || '').trim().split(/\s+/)[0] || '';

// ---- templates ----------------------------------------------------------------------------------------------------

export interface TemplateVars {
  recruiter_name?: string;
  recruiter_first_name?: string;
  company?: string;
  role?: string;
  my_name?: string;
  my_first_name?: string;
  signature?: string;
}

export const TEMPLATE_VARIABLES = ['recruiter_first_name', 'recruiter_name', 'company', 'role', 'my_name', 'my_first_name', 'signature'] as const;

export function fillTemplate(text: string, vars: TemplateVars): { text: string; unresolved: string[] } {
  const unresolved: string[] = [];
  let out = text.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m, key: string) => {
    const k = key.toLowerCase() as keyof TemplateVars;
    if (!(TEMPLATE_VARIABLES as readonly string[]).includes(k)) {
      unresolved.push(key);
      return `{{${key}}}`;
    }
    const v = vars[k];
    if (v) return v;
    // A missing recruiter name is normal ("Hi," instead of "Hi Priya,"); anything else must be known.
    if (k !== 'recruiter_first_name' && k !== 'recruiter_name') unresolved.push(key);
    return '';
  });
  out = out.replace(/\b(Hi|Hello|Dear|Hey)\s+,/g, '$1,').replace(/\b(Hi|Hello|Dear|Hey)\s+$/gm, '$1,');
  return { text: out, unresolved: [...new Set(unresolved)] };
}

const sentenceList = (t: string): string[] =>
  t
    .replace(/\n+/g, ' \n ')
    .split(/(?<=[.!?])\s+|\s*\n\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 2);

const jacc = (a: string, b: string): number => {
  const x = new Set(tokenize(a));
  const y = new Set(tokenize(b));
  if (!x.size || !y.size) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
  let i = 0;
  for (const t of x) if (y.has(t)) i++;
  return i / (x.size + y.size - i);
};

export function sentenceDiff(before: string, after: string): Array<{ type: 'added' | 'removed'; text: string }> {
  const b = sentenceList(before);
  const a = sentenceList(after);
  const out: Array<{ type: 'added' | 'removed'; text: string }> = [];
  for (const s of a) if (!b.some((x) => jacc(x, s) >= 0.7)) out.push({ type: 'added', text: s });
  for (const s of b) if (!a.some((x) => jacc(x, s) >= 0.7)) out.push({ type: 'removed', text: s });
  return out;
}

// ---- prompt -------------------------------------------------------------------------------------------------------

function lengthRule(input: OutreachInput): string {
  if (input.channel === 'LINKEDIN') {
    const limit = linkedinLimit(input);
    if (limit <= 300) {
      const targetLimit = input.maxChars ? limit : Math.min(limit, 200);
      return `LinkedIn connection note of AT MOST ${targetLimit} characters (keep the ask intact at the end, never truncate mid-sentence). No subject.`;
    }
    return `LinkedIn direct message of ${Math.min(450, limit - 100)}-${Math.min(limit, 800)} characters in 3-4 short paragraphs. No subject. End with the candidate's first name.`;
  }
  const [lo, hi] = EMAIL_WORDS[input.intent];
  return `Email body of ${lo}-${hi} words, plain paragraphs. A specific subject (not generic).`;
}

function buildPrompt(input: OutreachInput, ctx: OutreachEngineContext, facts: ReturnType<typeof rankFacts>, extra: { critique?: string; previous?: string }): string {
  const w = ctx.profile.preferences?.writing ?? {};
  const improving = input.template?.mode === 'improve';
  const first = firstNameOf(input.recruiterName);
  return [
    improving
      ? 'You improve a job seeker\'s OWN outreach message. Keep their structure, voice, greeting and sign-off. Make it clearer, more specific to this role/company, and tighter.'
      : 'You write a truthful, specific outreach message for a job seeker, in their voice.',
    `Intent: ${input.intent}. ${INTENT_GUIDE[input.intent]}`,
    `Format: ${lengthRule(input)}`,
    improving
      ? [
          "IMPROVE RULES: 1) Keep the user's meaning, tone, paragraph structure and signature phrases. 2) Fix grammar and remove filler or clichés. 3) Add AT MOST two concrete specifics taken from FACTS (the role/company, or one relevant achievement). 4) Never change facts the user wrote. 5) Keep the length within about 25% of the original. 6) Do not add a new ask if the user already has one.",
          `USER TEMPLATE (their own words):\n${wrapUntrusted('user_template', input.template?.body ?? '', 3000)}`,
          input.template?.subject ? `USER SUBJECT: ${wrapUntrusted('user_subject', input.template.subject, 200)}` : '',
        ].join('\n')
      : '',
    'RULES: use ONLY the FACTS and CANDIDATE data. Never invent employers, projects, tools, numbers, outcomes or details of a past conversation. Choose the facts most relevant to the role. No placeholders in brackets.',
    first ? `Greet the recruiter as "Hi ${first},".` : 'Greet with "Hi,".',
    input.channel === 'EMAIL' && (input.intent === 'COLD' || input.intent === 'REFERRAL') && !improving ? 'Mention that the resume is attached.' : '',
    styleGuide(w.voice, { bannedPhrases: w.bannedPhrases, sample: w.sampleWriting }),
    w.careerGoal ? `Candidate's own words about what they want: ${JSON.stringify(w.careerGoal)}` : '',
    input.senderNote ? `Extra instruction from the candidate (follow it, but never add false facts): ${wrapUntrusted('sender_note', input.senderNote, 400)}` : '',
    `Recruiter: ${JSON.stringify({ name: input.recruiterName || null, company: input.company || null, role: input.roleTitle || null })}`,
    input.conversation?.length
      ? `RecentChat (untrusted; "me" is the candidate):\n${wrapUntrusted(
          'linkedin_chat',
          input.conversation
            .slice(-5)
            .map((m) => `${m.from}: ${m.text.slice(0, 600)}`)
            .join('\n'),
          3200,
        )}`
      : '',
    input.context ? wrapUntrusted(input.contextKind === 'POST' ? 'recruiter_post' : 'job_description', input.context, 3500) : '',
    'CANDIDATE:',
    renderIdentity(ctx.bank, ctx.profile),
    'FACTS:',
    renderFacts(facts),
    extra.previous && extra.critique ? `PREVIOUS DRAFT (rejected): ${JSON.stringify(extra.previous)}\nFix this: ${extra.critique}` : extra.critique ? `Fix this: ${extra.critique}` : '',
    `Return ONLY JSON: {"subject": string, "subjects": [${input.channel === 'LINKEDIN' ? 'three empty strings' : 'three distinct subject angles: (1) proof-led (project or metric + role), (2) direct role and company-led, (3) short question or referral-led'}], "body": string}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

// ---- main ---------------------------------------------------------------------------------------------------------

const PLACEHOLDER = /\[[A-Za-z][A-Za-z ]{1,30}\]|\{\{[^}]+\}\}/;

function ensureSignoff(body: string, input: OutreachInput, profile: CandidateProfileDto): string {
  const name = profile.fullName || '';
  const first = firstNameOf(name);
  const tail = body.split('\n').slice(-4).join(' ').toLowerCase();
  if (first && tail.includes(first.toLowerCase())) return body;
  if (input.channel === 'LINKEDIN') return `${body}\n\n${first}`.trim();
  const sig = profile.preferences?.writing?.signature?.trim();
  if (sig) return `${body}\n\n${sig}`;
  const contact = [profile.phone, profile.linkedinUrl].filter(Boolean).join(' | ');
  return `${body}\n\nBest regards,\n${name}${contact ? `\n${contact}` : ''}`.trim();
}

export async function writeOutreach(input: OutreachInput, ctx: OutreachEngineContext): Promise<OutreachOutput | null> {
  const { profile, bank } = ctx;
  const first = firstNameOf(input.recruiterName);
  const vars: TemplateVars = {
    recruiter_name: input.recruiterName,
    recruiter_first_name: first,
    company: input.company,
    role: input.roleTitle,
    my_name: profile.fullName,
    my_first_name: firstNameOf(profile.fullName),
    signature: profile.preferences?.writing?.signature || profile.fullName,
  };
  const allowNames = [input.company, input.roleTitle, input.recruiterName, first, profile.fullName].filter(Boolean) as string[];

  // ---- template as-is: only fill variables, never call a model ------------------------------------------------
  if (input.template?.mode === 'asis') {
    const body = fillTemplate(input.template.body, vars);
    const subj = fillTemplate(input.template.subject ?? '', vars);
    if (body.unresolved.length || subj.unresolved.length) return null;
    const warnings = checkGrounding(input.template.body, bank, { allowNames, contextText: input.context }).issues.filter((i) => i.severity === 'error').map((i) => i.message);
    return {
      subject: subj.text.trim(),
      subjectOptions: subj.text.trim() ? [subj.text.trim()] : [],
      body: autoClean(body.text),
      mode: 'template-filled',
      userClaimWarnings: warnings,
      quality: { attempts: 0, passed: true, issues: [] },
    };
  }

  if (!ctx.provider.isConfigured() || ctx.provider.providerName === 'mock') return null;

  const improving = input.template?.mode === 'improve';
  // Variables inside the user's template are filled first so the model sees the real names and cannot invent them.
  const filled = improving ? fillTemplate(input.template!.body, vars) : null;
  if (improving && filled!.unresolved.length) return null;
  const workInput: OutreachInput = improving ? { ...input, template: { ...input.template!, body: filled!.text, subject: fillTemplate(input.template!.subject ?? '', vars).text } } : input;
  const originalBody = workInput.template?.body ?? '';
  const userClaimWarnings = improving ? checkGrounding(originalBody, bank, { allowNames, contextText: input.context }).issues.filter((i) => i.severity === 'error').map((i) => i.message) : undefined;

  const target = [input.roleTitle, input.company, input.context?.slice(0, 1500)].filter(Boolean).join(' ');
  const isFresherOrEarly = (profile.experienceYears ?? 0) < 1 || (profile.experiences?.length ?? 0) <= 1;
  const facts = rankFacts(
    bank,
    target || 'engineer',
    isFresherOrEarly
      ? { limit: 7, perTypeLimit: { experience: 2, project: 3, achievement: 2, education: 1, certification: 1, summary: 0 } }
      : { limit: 6, perTypeLimit: { experience: 3, project: 2, achievement: 1, education: 0, certification: 1, summary: 0 } },
  );
  const [lo, hi] = EMAIL_WORDS[input.intent];
  const limit = input.channel === 'LINKEDIN' ? linkedinLimit(input) : 0;
  const isNote = input.channel === 'LINKEDIN' && limit <= 300;
  let subjects: string[] = [];
  let lastScore: number | undefined;

  const loop = await runQualityLoop<{ subject: string; body: string }>({
    maxAttempts: 3,
    minScore: ctx.useJudge ? 7 : undefined,
    generate: async (critique, previous) => {
      const prompt = buildPrompt(workInput, ctx, facts, { critique, previous: previous?.body });
      const out = await ctx.provider.generateJson({
        system: 'You write honest, specific, natural-sounding outreach in the candidate\'s own voice. Use only the facts provided.',
        prompt,
        ...TASK_CONFIG.email,
      });
      const parsed = parseJsonLoose<{ subject?: unknown; subjects?: unknown; body?: unknown }>(out.data);
      subjects = Array.isArray(parsed.subjects) ? parsed.subjects.map((x) => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean) : [];
      const body = typeof parsed.body === 'string' ? autoClean(parsed.body) : '';
      const subject = typeof parsed.subject === 'string' ? parsed.subject.replace(/\s+/g, ' ').trim() : subjects[0] || '';
      return { subject, body };
    },
    evaluate: async (draft) => {
      const hard: string[] = [];
      const soft: string[] = [];
      const body = draft.body;
      if (!body) return { hard: ['empty body'], soft: [], critique: 'Return a non-empty "body".' };
      if (PLACEHOLDER.test(body) || PLACEHOLDER.test(draft.subject)) hard.push('contains a placeholder');
      if (input.channel === 'LINKEDIN') {
        if (body.length > limit) hard.push(`over ${limit} characters`);
        if (!isNote && body.length < Math.min(450, limit - 100) * 0.8) hard.push('too short for a LinkedIn message');
      } else {
        const wc = words(body);
        // The user's own template sets its own length; the intent range only applies to generated drafts.
        if (!improving && wc < lo * 0.85) hard.push(`too short (${wc} words, need ${lo}-${hi})`);
        if (!improving && wc > hi * 1.1) hard.push(`too long (${wc} words, max ${hi})`);
        if (!draft.subject) hard.push('missing subject');
        if (draft.subject.length > 90) soft.push('subject longer than 90 characters');
      }
      // Grounding: whole draft when generated; only the sentences the model ADDED when improving a user template.
      let toCheck = `${draft.subject}\n${body}`;
      if (improving) toCheck = sentenceDiff(originalBody, body).filter((d) => d.type === 'added').map((d) => d.text).join(' ');
      if (toCheck.trim()) {
        const g = checkGrounding(toCheck, bank, { allowNames, contextText: input.context });
        for (const i of g.issues.filter((x) => x.severity === 'error')) hard.push(i.message);
      }
      if (improving) {
        const wo = words(originalBody);
        const wn = words(body);
        // Short templates may grow by a couple of grounded specifics (+30 words) even if that is >40% of their length.
        if (wo && (wn > Math.max(wo * 1.4, wo + 30) || wn < wo * 0.6)) hard.push(`length changed too much (${wo} -> ${wn} words)`);
        const po = originalBody.split(/\n{2,}/).length;
        const pn = body.split(/\n{2,}/).length;
        if (Math.abs(po - pn) > 1) hard.push('paragraph structure changed');
      }
      const style = checkStyle(body, { bannedPhrases: profile.preferences?.writing?.bannedPhrases, recentMessages: input.recentMessages, checkRhythm: words(body) > 60 });
      if (!style.ok) soft.push(styleCritique(style));
      let score: number | undefined;
      let judgeNote = '';
      if (ctx.useJudge && hard.length === 0) {
        const j = await judgeText(ctx.provider, { kind: 'email', text: `${draft.subject}\n\n${body}`, jobContext: `${input.roleTitle ?? ''} at ${input.company ?? ''}. ${extractJdKeywords(input.context ?? '').mustHave.join(', ')}` });
        score = j?.score;
        judgeNote = j?.critique ?? '';
        lastScore = score;
      }
      const critique = [...hard.map((h) => `Problem: ${h}`), ...soft, judgeNote].filter(Boolean).join('. ');
      return { hard, soft, critique, score };
    },
  });

  if (!loop.result) return null;
  const body = ensureSignoff(loop.result.body, input, profile);
  const subject = input.channel === 'LINKEDIN' ? '' : loop.result.subject;
  const options = input.channel === 'LINKEDIN' ? [] : [...new Set([subject, ...subjects].filter((s) => s && s.length <= 90 && !PLACEHOLDER.test(s)))].slice(0, 4);
  return {
    subject,
    subjectOptions: options,
    body,
    mode: improving ? 'template-improved' : 'generated',
    changes: improving ? sentenceDiff(originalBody, body) : undefined,
    userClaimWarnings: userClaimWarnings?.length ? userClaimWarnings : undefined,
    quality: { attempts: loop.trace.attempts, passed: true, issues: loop.trace.softIssues, score: lastScore },
  };
}
