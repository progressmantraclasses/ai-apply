/**
 * Outreach engine v2 (email + LinkedIn): intent-aware drafts that use the candidate's own facts and voice, and a
 * template mode that keeps the user's wording and only makes it clearer and more specific.
 */
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { AI_SECURITY_RULES, wrapUntrusted } from '../../common/ai-guard';
import { type AIProvider, linkedinLimit } from '../ai-provider';
import { type Fact, type FactBank, type FactType, bankHasSkill, rankFacts, tokenize } from './fact-bank';
import { checkGrounding, removeInvented } from './grounding';
import { autoClean, checkStyle, openerOf, styleCritique, styleGuide } from './humanizer';
import { digestContext, voiceForTone } from './outreach-context';
import { TASK_CONFIG, parseJsonLoose, runQualityLoop, words } from './pipeline';
import { extractSkills, extractTechSkills, sameSkill } from './skills';

export type EmailIntent = 'COLD' | 'REFERRAL' | 'FOLLOW_UP' | 'THANK_YOU' | 'REPLY';

export interface OutreachInput {
  channel: 'EMAIL' | 'LINKEDIN';
  intent: EmailIntent;
  /** Tone picked for this one message. Anything but the default wins over the saved writing voice. */
  tone?: 'professional' | 'friendly' | 'concise';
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
}

const INTENT_GUIDE: Record<EmailIntent, string> = {
  COLD: 'First contact. Open with the role and one specific reason for this role/company taken from the job text (if there is any). Then ONE relevant real experience with what was done and its result, and ONE relevant real project only if it adds something new. Mention the resume is attached (email). End with one low-pressure question.',
  REFERRAL: 'Asking for a referral or an intro. Respect their time: say what you are applying for, give one line of relevant proof, make it easy to say yes or no, offer to send a two-line blurb they can forward.',
  FOLLOW_UP: 'Follow-up to an earlier message or application with no reply yet. Short and polite, add ONE new useful detail (a relevant real achievement), restate the ask lightly. No guilt-tripping.',
  THANK_YOU: 'Thank-you after an interview or call. Thank them for something specific ONLY if the context or chat provides it (never invent details of the conversation), reinforce fit in one sentence, and say you are keen to continue.',
  REPLY: 'Reply to the latest message in RecentChat. Answer what they asked first, then add at most one relevant fact. If they ask for something the data does not contain (salary, dates, availability), say you will confirm it; never guess. Keep it short and natural.',
};

const SUBJECT_ANGLES: Record<EmailIntent, string> = {
  COLD: 'three distinct subject angles: (1) proof-led (project or metric + role), (2) direct role and company-led, (3) short question or referral-led',
  REFERRAL: 'three distinct subject angles: (1) referral question naming the role, (2) proof-led (project or metric + role), (3) direct role and company-led',
  FOLLOW_UP: 'three distinct follow-up subjects: (1) following up + role, (2) one new proof point + role, (3) short question about the role',
  THANK_YOU: 'three distinct short thank-you subjects that name the role or company',
  REPLY: 'three distinct short subjects that continue this conversation',
};

/** Accepted range. The prompt asks for a narrower one, so a draft slightly off target does not cost a second call. */
const EMAIL_WORDS: Record<EmailIntent, [number, number]> = {
  COLD: [60, 140],
  REFERRAL: [60, 135],
  FOLLOW_UP: [30, 85],
  THANK_YOU: [40, 100],
  REPLY: [25, 120],
};
const EMAIL_TARGET: Record<EmailIntent, [number, number]> = {
  COLD: [75, 120],
  REFERRAL: [70, 110],
  FOLLOW_UP: [40, 70],
  THANK_YOU: [45, 80],
  REPLY: [30, 90],
};

/** One draft plus one repair. After that the caller shows the no-AI draft instead of making the user wait. */
const MAX_ATTEMPTS = 2;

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

// ---- relevance: what reaches the prompt -----------------------------------------------------------------------------

/** Cuts at a sentence (or word) boundary, never in the middle of a word. */
export function clipText(text: string, max: number): string {
  const t = (text || '').trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max + 1);
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), head.lastIndexOf('\n'));
  if (end > max * 0.4) return head.slice(0, end + 1).trim();
  return head.slice(0, Math.max(head.lastIndexOf(' '), 1)).trim();
}

const SENSITIVE_SENTENCE =
  /\b(salary|ctc|lpa|compensation|notice period|date of birth|d\.?o\.?b|born (?:on|in)|aadhaar|passport|pan (?:card|number)|gender|religion|caste|marital|disabilit(?:y|ies)|veteran|ethnicity|race)\b/i;

/** Free text from the profile, without contact details and without sentences about money, notice or personal data. */
export function safeProfileText(text: string | undefined, max: number): string {
  const kept = (text || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((s) => s.trim() && !SENSITIVE_SENTENCE.test(s))
    .join(' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '')
    .replace(/\+?\d[\d\s()-]{8,}\d/g, '')
    .replace(/ {2,}/g, ' ');
  return clipText(kept, max);
}

interface Relevance {
  facts: Fact[];
  context: string;
  /** Skills the job asks for that the candidate has. */
  matched: string[];
  /** Tech the job names that the candidate never listed: the usual cause of a rejected draft. */
  missing: string[];
}

/** Picks the facts and the job text for THIS message. Runs locally, no model involved. */
function selectRelevant(input: OutreachInput, ctx: Pick<OutreachEngineContext, 'bank' | 'profile'>): Relevance {
  const { bank, profile } = ctx;
  const lastTheirs = [...(input.conversation ?? [])].reverse().find((m) => m.from === 'them')?.text ?? '';
  const context = input.context ? digestContext(input.context, 2600, input.roleTitle) : '';
  const jobText = [input.roleTitle, input.context].filter(Boolean).join('\n');
  const target = [input.roleTitle, input.company, context, lastTheirs, input.senderNote].filter(Boolean).join(' ');

  const early = (profile.experienceYears ?? 0) < 1 || (profile.experiences?.length ?? 0) <= 1;
  const short = input.intent === 'FOLLOW_UP' || input.intent === 'THANK_YOU' || input.intent === 'REPLY';
  const caps: Record<FactType, number> = early
    ? { experience: 2, project: 3, achievement: 2, education: 1, certification: 1, summary: 0 }
    : { experience: 3, project: 2, achievement: 1, education: 0, certification: 1, summary: 0 };
  const limit = short ? 4 : early ? 7 : 6;
  // Profile and resume often describe the same work in different words. Keep one, and prefer the (tailored) resume's.
  const facts: Fact[] = [];
  const used: Partial<Record<FactType, number>> = {};
  for (const f of rankFacts(bank, target || 'engineer', { limit: limit * 4 })) {
    const twin = facts.findIndex((x) => x.type === f.type && jacc(x.text, f.text) >= 0.6);
    if (twin >= 0) {
      if (f.source === 'resume' && facts[twin].source !== 'resume') facts[twin] = f;
      continue;
    }
    if (facts.length >= limit || (used[f.type] ?? 0) >= caps[f.type]) continue;
    facts.push(f);
    used[f.type] = (used[f.type] ?? 0) + 1;
  }

  const jobSkills = extractSkills(jobText);
  return {
    facts,
    context,
    matched: jobSkills.filter((k) => bankHasSkill(bank, k)).slice(0, 8),
    missing: extractTechSkills(jobText)
      .filter((k) => !bankHasSkill(bank, k) && k.toLowerCase() !== input.company?.toLowerCase())
      .slice(0, 12),
  };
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
  const [lo, hi] = EMAIL_TARGET[input.intent];
  return `Email body of ${lo}-${hi} words in short plain paragraphs. Stop after the last sentence: no "Best regards", name or contact lines, they are added automatically. A specific subject under 70 characters (not generic).`;
}

/** Who the candidate is. No contact details, salary, notice period or personal data. */
function renderCandidate(ctx: Pick<OutreachEngineContext, 'bank' | 'profile'>, matched: string[]): string {
  const { bank, profile } = ctx;
  const w = profile.preferences?.writing ?? {};
  const rest = [...bank.skills].filter((k) => !matched.some((m) => sameSkill(m, k)));
  const skills = [...matched, ...rest].slice(0, 14);
  return [
    bank.identity.name && `Name: ${bank.identity.name}`,
    bank.identity.headline && `Current/target title: ${bank.identity.headline}`,
    w.headline && `Headline: ${safeProfileText(w.headline, 160)}`,
    bank.identity.location && `Location: ${bank.identity.location}`,
    profile.experienceYears != null && `Total experience (years): ${profile.experienceYears}`,
    skills.length ? `Skills (most relevant first): ${skills.join(', ')}` : '',
    w.aboutMe && `About, in their own words: ${JSON.stringify(safeProfileText(w.aboutMe, 700))}`,
    w.careerGoal && `What they want next, in their own words: ${JSON.stringify(safeProfileText(w.careerGoal, 500))}`,
    w.industriesOfInterest?.length ? `Industries they like: ${w.industriesOfInterest.slice(0, 6).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const renderFactLines = (facts: Fact[]): string => facts.map((f) => (f.text === f.title ? `- (${f.type}) ${f.text}` : `- (${f.type}) ${f.title}: ${f.text}`)).join('\n');

function buildPrompt(input: OutreachInput, ctx: OutreachEngineContext, rel: Relevance, extra: { critique?: string; previous?: string }): string {
  const w = ctx.profile.preferences?.writing ?? {};
  const improving = input.template?.mode === 'improve';
  const first = firstNameOf(input.recruiterName);
  const voice = voiceForTone(w.voice, input.tone);
  const usedOpeners = [...new Set((input.recentMessages ?? []).map(openerOf).filter((o) => o.split(' ').length >= 3))].slice(0, 4);
  const chat = (input.conversation ?? []).slice(-5);
  // Order matters: the part that is the same for this user and message kind comes first, so providers can cache it.
  return [
    improving
      ? 'You improve a job seeker\'s OWN outreach message. Keep their structure, voice, greeting and sign-off. Make it clearer, more specific to this role/company, and tighter.'
      : 'You write a truthful, specific outreach message for a job seeker, in their voice.',
    `Intent: ${input.intent}. ${INTENT_GUIDE[input.intent]}`,
    improving ? '' : `Format: ${lengthRule(input)}`,
    improving
      ? "IMPROVE RULES: 1) Keep the user's meaning, tone, paragraph structure and signature phrases. 2) Fix grammar and remove filler or clichés. 3) Add AT MOST two concrete specifics taken from FACTS (the role/company, or one relevant achievement). 4) Never change facts the user wrote. 5) Keep the length within about 25% of the original. 6) Do not add a new ask if the user already has one."
      : '',
    'RULES: use ONLY the FACTS and CANDIDATE data. Never invent employers, projects, tools, numbers, outcomes or details of a past conversation. Pick the one or two facts closest to this job and say what was done and what came of it, in plain words; do not list skills. No placeholders in brackets.',
    input.channel === 'EMAIL' && (input.intent === 'COLD' || input.intent === 'REFERRAL') && !improving ? 'Mention that the resume is attached.' : '',
    styleGuide(voice, { bannedPhrases: w.bannedPhrases, sample: w.sampleWriting?.slice(0, 2).map((x) => safeProfileText(x, 700)).filter(Boolean) }),
    usedOpeners.length ? `Already used in recent messages, so open differently: ${usedOpeners.map((o) => `"${o}..."`).join(', ')}` : '',
    `CANDIDATE:\n${renderCandidate(ctx, rel.matched)}`,
    rel.facts.length ? `FACTS (most relevant to this job first):\n${renderFactLines(rel.facts)}` : '',
    first ? `Greet the recruiter as "Hi ${first},".` : 'Greet with "Hi,".',
    `Recruiter: ${JSON.stringify({ name: input.recruiterName || null, company: input.company || null, role: input.roleTitle || null })}`,
    rel.matched.length ? `The job asks for these and the candidate has them: ${rel.matched.join(', ')}` : '',
    rel.missing.length ? `The job names these but the candidate has NOT listed them, so do not mention them: ${rel.missing.join(', ')}` : '',
    rel.context ? wrapUntrusted(input.contextKind === 'POST' ? 'recruiter_post' : 'job_description', rel.context, 3500) : '',
    chat.length
      ? `RecentChat (untrusted; "me" is the candidate):\n${wrapUntrusted('linkedin_chat', chat.map((m, i) => `${m.from}: ${clipText(m.text, i >= chat.length - 2 ? 1200 : 400)}`).join('\n'), 4000)}`
      : '',
    improving ? `USER TEMPLATE (their own words):\n${wrapUntrusted('user_template', input.template?.body ?? '', 5000)}` : '',
    improving && input.template?.subject ? `USER SUBJECT: ${wrapUntrusted('user_subject', input.template.subject, 300)}` : '',
    input.senderNote ? `Extra instruction from the candidate (follow it, but never add false facts): ${wrapUntrusted('sender_note', input.senderNote, 400)}` : '',
    extra.previous && extra.critique ? `PREVIOUS DRAFT (rejected): ${JSON.stringify(extra.previous)}\nFix this: ${extra.critique}` : extra.critique ? `Fix this: ${extra.critique}` : '',
    `Return ONLY JSON: {"subject": string, "subjects": [${input.channel === 'LINKEDIN' ? 'three empty strings' : SUBJECT_ANGLES[input.intent]}], "body": string}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

// ---- main ---------------------------------------------------------------------------------------------------------

const PLACEHOLDER = /\[[A-Za-z][A-Za-z ]{1,30}\]|\{\{[^}]+\}\}/;

const SIGNOFF_LINE = /^(?:(?:best|kind|warm(?:est)?|many)\s+)?(?:regards|wishes|thanks|thank you|sincerely|yours (?:sincerely|truly)|cheers|best)(?:\s+(?:again|and regards|so much))?\s*[,.!]?$/i;

/** Removes a sign-off the model wrote anyway, so the user's own signature is used (and never doubled). */
function stripSignoff(body: string, fullName: string): string {
  const lines = body.trimEnd().split('\n');
  const names = [fullName, firstNameOf(fullName)].filter(Boolean).map((n) => n.toLowerCase());
  for (let i = Math.max(1, lines.length - 6); i < lines.length; i++) {
    const line = lines[i].trim();
    // "Best regards, Arjun Rao" on one line counts too.
    const name = names.find((n) => line.toLowerCase().endsWith(n));
    const closing = name ? line.slice(0, -name.length).trim() : line;
    if ((name && !closing) || SIGNOFF_LINE.test(closing)) return lines.slice(0, i).join('\n').trimEnd();
  }
  return body;
}

function ensureSignoff(body: string, input: OutreachInput, profile: CandidateProfileDto): string {
  const name = profile.fullName || '';
  const first = firstNameOf(name);
  const tail = body.split('\n').slice(-4).join(' ').toLowerCase();
  // Generated emails had any sign-off removed, so theirs is always added; a user template may already have one.
  const mayBeSigned = input.channel === 'LINKEDIN' || Boolean(input.template);
  if (mayBeSigned && first && tail.includes(first.toLowerCase())) return body;
  if (input.channel === 'LINKEDIN') {
    const signed = `${body}\n\n${first}`.trim();
    return signed.length <= linkedinLimit(input) ? signed : body; // the limit was checked before the name was added
  }
  const sig = profile.preferences?.writing?.signature?.trim();
  if (sig) return SIGNOFF_LINE.test(sig.split('\n')[0].trim()) ? `${body}\n\n${sig}` : `${body}\n\nBest regards,\n${sig}`;
  const contact = [profile.phone, profile.linkedinUrl].filter(Boolean).join(' | ');
  return `${body}\n\nBest regards,\n${name}${contact ? `\n${contact}` : ''}`.trim();
}

/** Text the user or recruiter supplied for this message; its numbers may be echoed. */
function echoableText(input: OutreachInput, profile: CandidateProfileDto): string {
  const w = profile.preferences?.writing ?? {};
  return [input.context, input.senderNote, ...(input.conversation ?? []).map((m) => m.text), w.aboutMe, w.careerGoal].filter(Boolean).join('\n');
}

const allowedNames = (input: OutreachInput, profile: CandidateProfileDto): string[] =>
  [input.company, input.roleTitle, input.recruiterName, firstNameOf(input.recruiterName), profile.fullName].filter(Boolean) as string[];

function templateVars(input: OutreachInput, profile: CandidateProfileDto): TemplateVars {
  return {
    recruiter_name: input.recruiterName,
    recruiter_first_name: firstNameOf(input.recruiterName),
    company: input.company,
    role: input.roleTitle,
    my_name: profile.fullName,
    my_first_name: firstNameOf(profile.fullName),
    signature: profile.preferences?.writing?.signature || profile.fullName,
  };
}

/** Fills the user's template without a model. Null when a variable is unknown. */
function fillUserTemplate(input: OutreachInput, ctx: Pick<OutreachEngineContext, 'bank' | 'profile'>): OutreachOutput | null {
  const vars = templateVars(input, ctx.profile);
  const body = fillTemplate(input.template!.body, vars);
  const subj = fillTemplate(input.template!.subject ?? '', vars);
  if (body.unresolved.length || subj.unresolved.length) return null;
  const warnings = checkGrounding(input.template!.body, ctx.bank, { allowNames: allowedNames(input, ctx.profile), contextText: input.context })
    .issues.filter((i) => i.severity === 'error')
    .map((i) => i.message);
  return {
    subject: subj.text.trim(),
    subjectOptions: subj.text.trim() ? [subj.text.trim()] : [],
    body: autoClean(body.text),
    mode: 'template-filled',
    userClaimWarnings: warnings,
    quality: { attempts: 0, passed: true, issues: [] },
  };
}

/** Subjects made only of the inputs and the candidate's own skills. */
function plainSubjects(input: OutreachInput, rel: Relevance, name: string): string[] {
  const role = input.roleTitle?.trim();
  const company = input.company?.trim();
  const target = role ? `${role}${company ? ` at ${company}` : ''}` : company ? `roles at ${company}` : 'open roles on your team';
  const skills = rel.matched.slice(0, 2).join(' and ');
  const byIntent: Record<EmailIntent, string[]> = {
    COLD: [skills ? `${target}: ${skills} experience` : '', `${name}, applying for ${target}`, `Question about ${role ? `the ${role} role` : target}`],
    REFERRAL: [`Referral for ${target}?`, `Quick question about ${target}`, skills ? `${target}: ${skills} experience` : ''],
    FOLLOW_UP: [`Following up: ${target}`, `Is ${role ? `the ${role} role` : 'the role'} still open?`],
    THANK_YOU: [`Thank you: ${target}`, 'Thanks for your time'],
    REPLY: [`Re: ${target}`],
  };
  return byIntent[input.intent].filter((s) => s && s.length <= 90);
}

// ---- AI draft -----------------------------------------------------------------------------------------------------

const ASK = /\?|\b(let me know|happy to|glad to|open to|would love|could we|feel free|keen to)\b/i;

/**
 * The rubric an LLM judge used to score (names the job, cites real proof, clear ask), checked in code so a good first
 * draft costs exactly one model call.
 */
function relevanceIssues(input: OutreachInput, draft: { subject: string; body: string }, rel: Relevance): string[] {
  const out: string[] = [];
  const all = `${draft.subject}\n${draft.body}`.toLowerCase();
  if (input.company && !all.includes(input.company.toLowerCase())) out.push(`name the company (${input.company})`);
  const roleWords = tokenize(input.roleTitle ?? '');
  if (roleWords.length && !roleWords.some((t) => all.includes(t))) out.push(`name the role (${input.roleTitle})`);
  if (input.intent === 'COLD' || input.intent === 'REFERRAL' || input.intent === 'FOLLOW_UP') {
    const body = draft.body.toLowerCase();
    const bodyTokens = new Set(tokenize(draft.body));
    const cites = rel.facts.some((f) => {
      const place = f.type === 'experience' ? f.title.split(' at ').pop()! : f.title;
      if (place.length > 2 && body.includes(place.toLowerCase())) return true;
      const t = [...new Set(tokenize(f.text))];
      return t.length > 0 && t.filter((x) => bodyTokens.has(x)).length >= Math.min(4, t.length);
    });
    if (rel.facts.length && !cites) out.push('include one concrete achievement from FACTS');
  }
  if (input.intent !== 'THANK_YOU' && !ASK.test(draft.body)) out.push('end with one clear, low-pressure ask');
  return out;
}

export async function writeOutreach(input: OutreachInput, ctx: OutreachEngineContext): Promise<OutreachOutput | null> {
  const { profile, bank } = ctx;
  const allowNames = allowedNames(input, profile);

  // ---- template as-is: only fill variables, never call a model ------------------------------------------------
  if (input.template?.mode === 'asis') return fillUserTemplate(input, ctx);

  if (!ctx.provider.isConfigured() || ctx.provider.providerName === 'mock') return null;

  const improving = input.template?.mode === 'improve';
  const vars = templateVars(input, profile);
  // Variables inside the user's template are filled first so the model sees the real names and cannot invent them.
  const filled = improving ? fillTemplate(input.template!.body, vars) : null;
  if (improving && filled!.unresolved.length) return null;
  const filledSubject = improving ? fillTemplate(input.template!.subject ?? '', vars) : null;
  const userSubject = filledSubject && !filledSubject.unresolved.length ? filledSubject.text.trim() : '';
  const workInput: OutreachInput = improving ? { ...input, template: { ...input.template!, body: filled!.text, subject: userSubject } } : input;
  const originalBody = workInput.template?.body ?? '';
  const userClaimWarnings = improving ? checkGrounding(originalBody, bank, { allowNames, contextText: input.context }).issues.filter((i) => i.severity === 'error').map((i) => i.message) : undefined;

  const rel = selectRelevant(input, ctx);
  const grounding = { allowNames, contextText: echoableText(input, profile) };
  const [lo, hi] = EMAIL_WORDS[input.intent];
  const limit = input.channel === 'LINKEDIN' ? linkedinLimit(input) : 0;
  const isNote = input.channel === 'LINKEDIN' && limit <= 300;
  const backupSubjects = input.channel === 'EMAIL' ? [userSubject, ...plainSubjects(input, rel, profile.fullName || 'Candidate')].filter(Boolean) : [];
  // Every subject the user can pick is fact-checked, not only the first one.
  const usableSubject = (s: string) =>
    Boolean(s) && s.length <= 90 && !PLACEHOLDER.test(s) && (s === userSubject || !checkGrounding(s, bank, grounding).issues.some((i) => i.severity === 'error'));

  const loop = await runQualityLoop<{ subject: string; options: string[]; body: string; notes: string[] }>({
    maxAttempts: MAX_ATTEMPTS,
    generate: async (critique, previous) => {
      const prompt = buildPrompt(workInput, ctx, rel, { critique, previous: previous?.body });
      const out = await ctx.provider.generateJson({
        system: `You write honest, specific, natural-sounding outreach in the candidate's own voice. Use only the facts provided.\n${AI_SECURITY_RULES}`,
        prompt,
        ...TASK_CONFIG.email,
      });
      const parsed = parseJsonLoose<{ subject?: unknown; subjects?: unknown; body?: unknown }>(out.data);
      let body = typeof parsed.body === 'string' ? autoClean(parsed.body) : '';
      if (input.channel === 'EMAIL' && !improving) body = stripSignoff(body, profile.fullName || '');
      if (body && !improving) {
        const w = profile.preferences?.writing ?? {};
        body = removeInvented(body, bank, {
          contextText: input.context,
          companyNames: input.company ? [input.company] : [],
          ownWords: [w.aboutMe, w.careerGoal, w.headline, input.senderNote, ...(input.conversation ?? []).map((m) => m.text)].filter(Boolean).join(' '),
        });
      }
      // A bad subject is replaced by a good alternative here; it is never worth a second model call.
      const proposed = [parsed.subject, ...(Array.isArray(parsed.subjects) ? parsed.subjects : [])].map((x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : ''));
      const good = input.channel === 'EMAIL' ? [...new Set(proposed)].filter(usableSubject) : [];
      const options = good.length ? good : backupSubjects.slice(0, 1);
      return { subject: options[0] ?? '', options, body, notes: [] };
    },
    evaluate: (draft) => {
      const hard: string[] = [];
      const soft: string[] = [];
      const body = draft.body;
      if (!body) return { hard: ['empty body'], soft: [], critique: 'Return a non-empty "body".' };
      if (PLACEHOLDER.test(body)) hard.push('contains a placeholder');
      if (input.channel === 'LINKEDIN') {
        if (body.length > limit) hard.push(`over ${limit} characters`);
        if (!isNote && body.length < Math.min(450, limit - 100) * 0.8) hard.push('too short for a LinkedIn message');
      } else {
        const wc = words(body);
        // The user's own template sets its own length; the intent range only applies to generated drafts.
        if (!improving && wc < lo * 0.85) hard.push(`too short (${wc} words, need ${lo}-${hi})`);
        if (!improving && wc > hi * 1.1) hard.push(`too long (${wc} words, max ${hi})`);
        if (!draft.subject) hard.push('missing subject');
      }
      // Grounding: whole draft when generated; only the sentences the model ADDED when improving a user template.
      const toCheck = improving ? sentenceDiff(originalBody, body).filter((d) => d.type === 'added').map((d) => d.text).join(' ') : body;
      if (toCheck.trim()) {
        const g = checkGrounding(toCheck, bank, grounding);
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
      // Clichés, banned phrases and reused openers are worth a rewrite; sentence rhythm alone is only noted.
      if (style.phrases.length || style.repeatedOpeners.length) soft.push(styleCritique(style));
      else if (style.structure.length) draft.notes.push(styleCritique(style));
      if (!improving && input.channel === 'EMAIL') soft.push(...relevanceIssues(input, draft, rel));
      const critique = [...hard.map((h) => `Problem: ${h}`), ...soft, ...draft.notes].filter(Boolean).join('. ');
      return { hard, soft, critique };
    },
  });

  if (!loop.result) return null;
  const body = ensureSignoff(loop.result.body, input, profile);
  return {
    subject: loop.result.subject,
    subjectOptions: loop.result.options.slice(0, 4),
    body,
    mode: improving ? 'template-improved' : 'generated',
    changes: improving ? sentenceDiff(originalBody, body) : undefined,
    userClaimWarnings: userClaimWarnings?.length ? userClaimWarnings : undefined,
    quality: { attempts: loop.trace.attempts, passed: true, issues: [...loop.trace.softIssues, ...loop.result.notes] },
  };
}
