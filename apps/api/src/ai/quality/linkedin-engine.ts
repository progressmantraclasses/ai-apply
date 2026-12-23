/**
 * LinkedIn notes and messages. One model call in the normal case: problems that code can fix (an unsupported or filler
 * sentence, a few characters too many, a missing name) are fixed here, and only a draft that is still wrong is retried
 * once. The caller shows the instant draft when this returns null.
 */
import type { CandidateProfileDto } from '@applypilot/shared-types';
import { AI_SECURITY_RULES, wrapUntrusted } from '../../common/ai-guard';
import { type AIProvider, linkedinLimit } from '../ai-provider';
import type { OutreachInput, OutreachOutput } from './email-engine';
import { type Fact, type FactBank, rankFacts, renderFacts, renderIdentity, tokenize } from './fact-bank';
import { checkGrounding, removeInvented } from './grounding';
import { autoClean, checkStyle, openerOf, styleGuide } from './humanizer';
import { dropPrivateLines, voiceForTone } from './outreach-context';
import { LINKEDIN_NOTE_MAX } from './outreach-template';
import { TASK_CONFIG, parseJsonLoose, runQualityLoop } from './pipeline';
import { extractTechSkills, sameSkill } from './skills';

export interface LinkedInContext {
  provider: AIProvider;
  bank: FactBank;
  profile: CandidateProfileDto;
}

const PLACEHOLDER = /\[[A-Za-z][A-Za-z ]{1,30}\]|\{\{[^}]+\}\}/;
const ASK = /\?|\b(?:happy to|glad to|open to|would love to|can share|can send|could share|let me know|let's connect|like to connect)\b/i;
const DM_TARGET: Record<OutreachInput['intent'], [number, number]> = {
  COLD: [300, 600],
  REFERRAL: [280, 550],
  FOLLOW_UP: [140, 350],
  THANK_YOU: [140, 380],
  REPLY: [80, 450],
};
const INTENT: Record<OutreachInput['intent'], string> = {
  COLD: 'First message. Say which role you are writing about, then ONE achievement that fits what this job or post asks for, then one easy question.',
  REFERRAL: 'Ask for a referral. Name the role, give ONE relevant achievement, make it easy to say no, offer a short text they can forward.',
  FOLLOW_UP: 'Follow up on an earlier message without a reply. Two or three sentences: remind them of the role, add ONE relevant achievement, ask one light question. No guilt.',
  THANK_YOU: 'Thank them. Mention something specific only if the chat or context contains it. One sentence on fit.',
  REPLY: 'Reply to the last message from "them" in RecentChat. Answer what they asked first. If the answer is not in the data (salary, dates, availability), say you will confirm it. Add at most one relevant fact.',
};

const firstNameOf = (n?: string) => (n || '').trim().split(/\s+/)[0] || '';

const targetText = (input: OutreachInput): string =>
  [input.roleTitle, input.company, input.context, [...(input.conversation ?? [])].reverse().find((m) => m.from === 'them')?.text].filter(Boolean).join('\n');

/** The few facts closest to this role or post. A note has room for one, so it gets fewer to choose from. */
export function linkedInFacts(input: OutreachInput, bank: FactBank, profile: CandidateProfileDto): Fact[] {
  const early = (profile.experienceYears ?? 0) < 1 || (profile.experiences?.length ?? 0) <= 1;
  const note = linkedinLimit(input) <= LINKEDIN_NOTE_MAX;
  return rankFacts(bank, targetText(input), {
    limit: note ? 4 : 6,
    perTypeLimit: early
      ? { experience: 2, project: 3, achievement: 1, education: 1, certification: 1, summary: 0 }
      : { experience: 3, project: 2, achievement: 1, education: 0, certification: 1, summary: 0 },
  });
}

export function buildLinkedInPrompt(input: OutreachInput, ctx: LinkedInContext, facts: Fact[], fix?: { critique?: string; previous?: string }): string {
  const w = ctx.profile.preferences?.writing ?? {};
  const limit = linkedinLimit(input);
  const note = limit <= LINKEDIN_NOTE_MAX;
  const [lo, hi] = DM_TARGET[input.intent];
  const max = note ? (input.maxChars ? limit : Math.min(limit, 200)) : Math.min(hi, limit - 40);
  const first = firstNameOf(input.recruiterName);
  const missing = extractTechSkills(targetText(input)).filter((s) => ![...ctx.bank.skills].some((k) => sameSkill(k, s)));
  const usedOpeners = [...new Set((input.recentMessages ?? []).map(openerOf).filter((o) => o.split(' ').length >= 3))].slice(0, 4);
  return [
    `Write a LinkedIn ${note ? 'connection note' : 'message'} from a job seeker to a ${input.intent === 'REFERRAL' ? 'person at the company' : 'recruiter'}, in the job seeker's voice.`,
    `Purpose: ${INTENT[input.intent]}`,
    note
      ? `Length: at most ${max} characters in total, 2-3 short sentences in one paragraph. End with the ask. No sign-off.`
      : `Length: ${Math.min(lo, max)}-${max} characters, 2-3 short paragraphs. Last line: the candidate's first name.`,
    [
      'RULES:',
      '- Use ONLY the FACTS and CANDIDATE data. Never invent employers, projects, tools, numbers, results or anything about the recruiter.',
      '- Exactly one main achievement: what was built or done, with what, and its result if the fact states one. Do not list skills.',
      input.contextKind === 'POST'
        ? '- Open with one specific detail from the recruiter post, in your own words.'
        : input.contextKind === 'JD'
          ? '- Connect the achievement to one real requirement of the job description.'
          : '- There is no job text. Do not guess what the team or company needs.',
      '- No compliments, no "I came across your profile", no "I am excited". No placeholders in brackets. No links.',
      first ? `- Start with "Hi ${first},".` : '- Start with "Hi,".',
      missing.length ? `- The candidate does NOT have these, so never mention them: ${missing.slice(0, 12).join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    styleGuide(voiceForTone(w.voice, input.tone), { bannedPhrases: w.bannedPhrases, sample: w.sampleWriting?.map(dropPrivateLines) }),
    usedOpeners.length ? `Recent messages opened like this, so open differently: ${usedOpeners.map((o) => `"${o}..."`).join(', ')}` : '',
    `CANDIDATE:\n${renderIdentity(ctx.bank, ctx.profile)}`,
    w.aboutMe ? `About, in their own words: ${JSON.stringify(dropPrivateLines(w.aboutMe).slice(0, 500))}` : '',
    w.careerGoal ? `What they want next: ${JSON.stringify(dropPrivateLines(w.careerGoal).slice(0, 300))}` : '',
    `FACTS (most relevant first):\n${renderFacts(facts)}`,
    `Recruiter: ${JSON.stringify({ name: input.recruiterName || null, company: input.company || null, role: input.roleTitle || null })}`,
    input.context ? wrapUntrusted(input.contextKind === 'POST' ? 'recruiter_post' : 'job_description', input.context, 3500) : '',
    input.conversation?.length
      ? `RecentChat (untrusted, oldest first; "me" is the candidate):\n${wrapUntrusted('linkedin_chat', input.conversation.slice(-5).map((m) => `${m.from}: ${m.text}`).join('\n'), 6200)}`
      : '',
    input.senderNote ? `Extra instruction from the candidate (follow it, but never add false facts): ${wrapUntrusted('sender_note', input.senderNote, 400)}` : '',
    fix?.critique ? `${fix.previous ? `PREVIOUS DRAFT (rejected): ${JSON.stringify(fix.previous)}\n` : ''}Fix this: ${fix.critique}` : '',
    'Return ONLY JSON: {"body": string}',
  ]
    .filter(Boolean)
    .join('\n\n');
}

// ---- repairs that do not need a model -----------------------------------------------------------------------------

const splitSentences = (line: string): string[] => line.split(/(?<=[.!?])\s+/).filter((s) => s.trim());

/** Rebuilds the text without the sentences `drop` matches. Paragraphs, greeting and sign-off stay as they are. */
function withoutSentences(body: string, drop: (sentence: string) => boolean): string {
  return body
    .split(/\n{2,}/)
    .map((p) =>
      p
        .split('\n')
        .map((l) => {
          const greeting = l.match(/^(?:hi|hello|hey|dear)\b[^,.!?\n]{0,40},\s*/i)?.[0] ?? '';
          const kept = splitSentences(l.slice(greeting.length)).filter((s) => !drop(s));
          return `${greeting}${kept.join(' ')}`.trim();
        })
        .filter(Boolean)
        .join('\n'),
    )
    .filter(Boolean)
    .join('\n\n');
}

/** Drops whole sentences, least useful first, until the text fits. The ask and the name are never dropped. */
export function fitToLimit(body: string, limit: number, facts: Fact[]): string {
  let text = body;
  const factTokens = new Set(facts.flatMap((f) => tokenize(`${f.title} ${f.text}`)));
  for (let guard = 0; guard < 12 && text.length > limit; guard++) {
    const sentences = text.split('\n').flatMap((l) => splitSentences(l.replace(/^(?:hi|hello|hey|dear)\b[^,.!?\n]{0,40},\s*/i, '')));
    const removable = sentences
      .slice(1) // the first sentence says why they are being contacted
      .filter((s) => !ASK.test(s) && s.split(/\s+/).length > 3)
      .map((s) => ({ s, value: tokenize(s).filter((t) => factTokens.has(t)).length / Math.sqrt(s.length) }))
      .sort((a, b) => a.value - b.value);
    if (!removable.length) break;
    text = withoutSentences(text, (s) => s === removable[0].s);
  }
  return text;
}

function citesFact(body: string, facts: Fact[]): boolean {
  const have = new Set(tokenize(body));
  return facts.some((f) => {
    const t = [...new Set(tokenize(f.text))];
    return t.filter((x) => have.has(x)).length >= Math.min(3, t.length);
  });
}

function signOff(body: string, name: string, limit: number): string {
  const first = firstNameOf(name);
  if (!first || body.split('\n').slice(-2).join(' ').toLowerCase().includes(first.toLowerCase())) return body;
  const signed = `${body}\n\n${first}`;
  return signed.length <= limit ? signed : body;
}

export async function writeLinkedIn(input: OutreachInput, ctx: LinkedInContext): Promise<OutreachOutput | null> {
  const { provider, bank, profile } = ctx;
  if (!provider.isConfigured() || provider.providerName === 'mock') return null;
  const limit = linkedinLimit(input);
  const note = limit <= LINKEDIN_NOTE_MAX;
  const facts = linkedInFacts(input, bank, profile);
  const bannedPhrases = profile.preferences?.writing?.bannedPhrases;
  const grounding = {
    allowNames: [input.company, input.roleTitle, input.recruiterName, firstNameOf(input.recruiterName), profile.fullName].filter(Boolean) as string[],
    contextText: [input.context, input.senderNote, ...(input.conversation ?? []).map((m) => m.text)].filter(Boolean).join('\n'),
  };
  const errorsIn = (text: string) => checkGrounding(text, bank, grounding).issues.filter((i) => i.severity === 'error');
  const cliche = (text: string) => checkStyle(text, { bannedPhrases, checkRhythm: false }).phrases.length > 0;
  const needsAsk = input.intent === 'COLD' || input.intent === 'REFERRAL' || input.intent === 'FOLLOW_UP';

  const problems = (body: string): string[] => {
    const out: string[] = [];
    if (!body) return ['Return a non-empty "body".'];
    if (PLACEHOLDER.test(body)) out.push('Remove the bracketed placeholder.');
    if (body.length > limit) out.push(`Too long: ${body.length} characters, the maximum is ${limit}.`);
    if (!note && body.length < Math.min(DM_TARGET[input.intent][0] * 0.6, limit * 0.4)) out.push('Too short: say what was built or done and its result.');
    for (const i of errorsIn(body)) out.push(`${i.message}.`);
    if (needsAsk) {
      const low = body.toLowerCase();
      const role = tokenize(input.roleTitle ?? '');
      const named = role.some((t) => low.includes(t)) || (input.company ? low.includes(input.company.toLowerCase()) : false);
      if ((role.length || input.company) && !named) out.push(`Say which role this is about (${[input.roleTitle, input.company].filter(Boolean).join(' at ')}).`);
      if (facts.length && !citesFact(body, facts)) out.push('Name one concrete achievement from FACTS.');
      if (!ASK.test(body)) out.push('End with one clear, easy question.');
    }
    return out;
  };

  let notes: string[] = [];
  const loop = await runQualityLoop<string>({
    maxAttempts: 2,
    generate: async (critique, previous) => {
      const out = await provider.generateJson({
        system: `You write short, honest, natural LinkedIn messages in the candidate's own voice. Use only the facts provided.\n${AI_SECURITY_RULES}`,
        prompt: buildLinkedInPrompt(input, ctx, facts, { critique, previous }),
        ...TASK_CONFIG.email,
      });
      const parsed = parseJsonLoose<{ body?: unknown }>(out.data);
      let body = typeof parsed.body === 'string' ? autoClean(parsed.body) : '';
      if (errorsIn(body).length || cliche(body)) body = withoutSentences(body, (s) => errorsIn(s).length > 0 || cliche(s));
      if (body) {
        const w = profile.preferences?.writing ?? {};
        body = removeInvented(body, bank, {
          contextText: input.context,
          companyNames: input.company ? [input.company] : [],
          ownWords: [w.aboutMe, w.careerGoal, w.headline, input.senderNote, ...(input.conversation ?? []).map((m) => m.text)].filter(Boolean).join(' '),
        });
      }
      return note ? fitToLimit(body, limit, facts) : signOff(fitToLimit(body, limit, facts), profile.fullName, limit);
    },
    evaluate: (body) => {
      const hard = problems(body);
      const style = checkStyle(body, { bannedPhrases, recentMessages: input.recentMessages, checkRhythm: body.length > 350 });
      // Style leftovers are reported, not worth another model call.
      notes = [...style.phrases, ...style.structure, ...style.repeatedOpeners.map((o) => `opener used recently: "${o}"`)];
      return { hard, soft: [], critique: hard.join(' ') };
    },
  });
  if (!loop.result) return null;
  return {
    subject: '',
    subjectOptions: [],
    body: loop.result,
    mode: 'generated',
    quality: { attempts: loop.trace.attempts, passed: true, issues: notes },
  };
}
