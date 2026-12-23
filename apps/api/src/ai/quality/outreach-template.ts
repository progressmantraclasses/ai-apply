/**
 * Instant outreach drafts: no model call, only the candidate's own facts. Used as the first draft on screen while the
 * AI version is being written, and as the fallback when no provider is available.
 *
 * Every sentence is either fixed wording or a whole clause from the profile / resume. When something does not fit, a
 * shorter variant is used; text is never sliced, so the ask always survives.
 */
import type { OutreachDraft, OutreachDraftParams } from '../ai-provider';
import { numberTokens } from './fact-bank';
import { checkStyle, simplifyWords } from './humanizer';
import { isPrivateLine } from './outreach-context';
import { extractSkills, extractTechSkills, sameSkill } from './skills';

export const LINKEDIN_NOTE_MAX = 300;
export const LINKEDIN_DM_MAX = 900;
/** Free LinkedIn accounts allow 200 characters in a connection note. */
const LINKEDIN_NOTE_SAFE = 200;

/** Max body length for a LinkedIn draft: 'note' = connection-request note, default = a real DM. */
export function linkedinLimit(params: Pick<OutreachDraftParams, 'variant' | 'maxChars'>): number {
  if (params.maxChars && params.maxChars > 50) return Math.min(params.maxChars, LINKEDIN_DM_MAX);
  return params.variant === 'note' ? LINKEDIN_NOTE_MAX : LINKEDIN_DM_MAX;
}

function firstName(name?: string | null): string {
  const clean = (name || '').trim().split(/\s+/)[0] || '';
  return clean.replace(/[^\p{L}'-]/gu, '');
}

const STOP = new Set(['the', 'and', 'for', 'with', 'you', 'our', 'are', 'will', 'have', 'this', 'that', 'from', 'your', 'role', 'work', 'team']);
function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9+#.]{2,}/g) ?? []).map((w) => w.replace(/\.+$/, '')).filter((w) => w.length > 1 && !STOP.has(w));
}

export interface OutreachFact {
  title: string;
  /** Employer; empty for projects. */
  company: string;
  role: string;
  detail: string;
  tech: string[];
  score: number;
  current: boolean;
  /** Bullets of this entry, best evidence for the target first. */
  points: string[];
}

const TECH_ROLE =
  /\b(engineer|developer|sde|swe|sre|backend|frontend|full[\s-]?stack|software|data|ml|ai|devops|mobile|android|ios|analyst|architect|qa|security)\b/i;

const pointsOf = (detail: string): string[] =>
  detail
    .split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])|\s[•▪●]\s/)
    .map((l) => l.replace(/^[\s\-•*–·▪●]+/, '').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length >= 8 && !isPrivateLine(l));

/** Pick profile + resume facts that are safe to cite (never invents anything), ranked by relevance to role/JD. */
export function pickOutreachFacts(params: OutreachDraftParams): {
  skills: string[];
  highlight: string | null;
  headline: string;
  experiences: OutreachFact[];
  projects: OutreachFact[];
} {
  const profile = params.profile;
  const rd = (params.resumeData ?? {}) as {
    skills?: unknown;
    experiences?: Array<{ company?: string; designation?: string; description?: string | null; isCurrent?: boolean; endDate?: string | null }>;
    projects?: Array<{ title?: string; description?: string | null; technologies?: string[] }>;
  };
  const roleText = `${params.roleTitle || ''} ${params.context || ''}`;
  const target = new Set(words(roleText));
  const targetSkills = extractSkills(roleText);
  const isTechRole = TECH_ROLE.test(roleText);
  const overlap = (text: string) => {
    const wordHits = new Set(words(text).filter((w) => target.has(w))).size;
    const textSkills = extractTechSkills(text);
    const skillHits = textSkills.filter((s) => targetSkills.some((t) => sameSkill(t, s))).length * 2;
    const techSignal = isTechRole ? (textSkills.length > 0 ? 0.5 : 0) + (TECH_ROLE.test(text) ? 0.5 : 0) : 0;
    return wordHits + skillHits + techSignal;
  };
  const rankPoints = (detail: string) =>
    pointsOf(detail)
      .map((p, i) => ({ p, s: overlap(p) + (numberTokens(p).length ? 1.5 : 0) - i * 0.05 }))
      .sort((a, b) => b.s - a.s)
      .map((x) => x.p);

  const resumeSkills = Array.isArray(rd.skills) ? (rd.skills.filter((x) => typeof x === 'string') as string[]) : [];
  const allSkills = Array.from(new Set([...(profile.skills ?? []).map((s) => s.name), ...resumeSkills].filter(Boolean)));
  // Alias-aware whole-word match: a plain substring test finds "Go" in "good" and "R" in everything.
  const lowerRole = roleText.toLowerCase();
  const mentioned = (s: string) => {
    if (targetSkills.some((t) => sameSkill(t, s))) return true;
    if (s.trim().length < 3 || extractSkills(s).length) return false;
    const esc = s.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${esc}(?![a-z0-9])`).test(lowerRole);
  };
  const relevantSkills = allSkills.filter(mentioned);
  const skills = (relevantSkills.length ? relevantSkills : allSkills).slice(0, 5);

  // The same job can be in the profile and in the resume: keep one entry with the evidence from both.
  const merged = new Map<string, { company: string; role: string; details: string[]; current: boolean }>();
  for (const e of [...(profile.experiences ?? []), ...(rd.experiences ?? [])]) {
    const company = (e.company || '').trim();
    const role = (e.designation || '').trim();
    if (!company && !role) continue;
    const key = `${company.toLowerCase()}|${role.toLowerCase()}`;
    const cur = merged.get(key) ?? { company, role, details: [], current: false };
    if (e.description?.trim()) cur.details.push(e.description.trim());
    cur.current = cur.current || e.isCurrent === true || /present|current/i.test(e.endDate || '');
    merged.set(key, cur);
  }
  const experiences: OutreachFact[] = [...merged.values()]
    .map((e, i) => {
      const detail = e.details.join('\n');
      return {
        title: [e.role, e.company].filter(Boolean).join(' at '),
        company: e.company,
        role: e.role,
        detail,
        tech: [],
        current: e.current,
        points: rankPoints(detail),
        score: overlap(`${e.role} ${detail}`) * 3 - i * 0.1,
      };
    })
    .sort((a, b) => b.score - a.score);

  const mergedProjects = new Map<string, { title: string; details: string[]; tech: string[] }>();
  for (const p of [...(profile.projects ?? []), ...(rd.projects ?? [])]) {
    const title = (p.title || '').trim();
    if (!title) continue;
    const cur = mergedProjects.get(title.toLowerCase()) ?? { title, details: [], tech: [] };
    if (p.description?.trim()) cur.details.push(p.description.trim());
    cur.tech.push(...(p.technologies ?? []).filter((t) => t && !cur.tech.some((x) => sameSkill(x, t))));
    mergedProjects.set(title.toLowerCase(), cur);
  }
  const projects: OutreachFact[] = [...mergedProjects.values()]
    .map((p, i) => {
      const detail = p.details.join('\n');
      return {
        title: p.title,
        company: '',
        role: '',
        detail,
        tech: [...p.tech].sort((a, b) => Number(mentioned(b)) - Number(mentioned(a))),
        current: false,
        points: rankPoints(detail),
        score: overlap(`${p.title} ${detail} ${p.tech.join(' ')}`) * 3 - i * 0.1,
      };
    })
    .sort((a, b) => b.score - a.score);

  const top = experiences[0];
  const headline = profile.currentDesignation || experiences.find((e) => e.current)?.role || '';
  return { skills, highlight: top?.title || null, headline, experiences, projects };
}

function withArticle(phrase: string): string {
  const clean = (phrase || '').trim();
  if (/^(a|an|the)\s+/i.test(clean)) return clean;
  const firstWord = clean.split(/[\s/-]+/)[0] || '';
  // Acronyms are read letter by letter: "an SDE", "an ML engineer", but "a UI designer".
  if (/^(SDE|SRE|ML|LLM|SQL|NLP|HR|MBA|MCA|MSC|R&D|API|AWS)$/i.test(firstWord)) return `an ${clean}`;
  if (/^(UI|UX|uni|use|user|euro)/i.test(firstWord)) return `a ${clean}`;
  return /^[aeiou]/i.test(firstWord) ? `an ${clean}` : `a ${clean}`;
}

// ---- turning a resume bullet into a sentence ----------------------------------------------------------------------

const IRREGULAR_PAST = new Set(
  'built rebuilt wrote rewrote led ran made cut grew set drove won taught sped held took brought gave kept oversaw began chose sold spoke put did went became'.split(' '),
);
/** End in -ed but usually start a noun phrase ("Distributed systems design"). */
const NOT_A_VERB = new Set('embedded distributed advanced based speed need feed seed related unified'.split(' '));
const BASE_TO_PAST: Record<string, string> = {
  develop: 'developed',
  create: 'created',
  implement: 'implemented',
  manage: 'managed',
  maintain: 'maintained',
  collaborate: 'collaborated',
  optimize: 'optimized',
  optimise: 'optimised',
  integrate: 'integrated',
  deploy: 'deployed',
  write: 'wrote',
  improve: 'improved',
  automate: 'automated',
  analyze: 'analyzed',
  analyse: 'analysed',
  handle: 'handled',
  reduce: 'reduced',
  deliver: 'delivered',
};

export interface Clause {
  /** "I <text>" reads correctly when verb is true; otherwise it is a noun phrase. */
  verb: boolean;
  text: string;
}

/** "Built X" -> {verb, "built X"}; "REST APIs development" -> noun phrase with its casing kept. */
export function toClause(point: string): Clause {
  let t = simplifyWords(point.replace(/^[\s\-•*–·▪●]+/, '').replace(/\s+/g, ' ').trim())
    .replace(/[.;,:\s]+$/, '')
    .replace(/^I\s+(?:have\s+)?/i, '');
  t = t.replace(/^(?:successfully|actively|effectively|independently|single-handedly)\s+(?=\w)/i, '');
  if (/^responsible for\b/i.test(t)) return { verb: true, text: `was r${t.slice(1)}` };
  const first = (t.match(/^[A-Za-z-]+/)?.[0] ?? '').toLowerCase();
  const lowerFirst = () => first + t.slice(first.length);
  if (BASE_TO_PAST[first]) {
    const rest = t.slice(first.length).replace(/^(\s+and\s+|,\s*)([a-z]+)\b/i, (m, sep: string, w: string) => (BASE_TO_PAST[w.toLowerCase()] ? `${sep}${BASE_TO_PAST[w.toLowerCase()]}` : m));
    return { verb: true, text: `${BASE_TO_PAST[first]}${rest}` };
  }
  if (IRREGULAR_PAST.has(first) || (/[a-z]{2}ed$/.test(first) && !NOT_A_VERB.has(first))) return { verb: true, text: lowerFirst() };
  if (/[a-z]{3}ing$/.test(first) && /\s/.test(t)) return { verb: true, text: `worked on ${lowerFirst()}` };
  return { verb: false, text: t };
}

/** The clause in full, then shorter versions that end at a natural break. Never cut inside a phrase. */
function shorter(text: string): string[] {
  const out = [text];
  for (const m of [...text.matchAll(/[,;]\s|\s[-–—]\s|\s(?=(?:which|resulting in|using)\s)/g)].reverse()) {
    const head = text.slice(0, m.index).replace(/[,;\s]+$/, '');
    if (head.length >= 24 && head.split(/\s+/).length >= 5) out.push(head);
  }
  return out;
}

const uncapArticle = (t: string) => t.replace(/^(An?|The)\s/, (m) => m.toLowerCase());

/** One line about a job, longest first. */
function experienceLines(e: OutreachFact, style: 'short' | 'full'): string[] {
  const out: string[] = [];
  for (const p of e.points.slice(0, 3)) {
    const c = toClause(p);
    for (const t of shorter(c.text)) {
      if (style === 'short') {
        if (!c.verb) continue;
        out.push(e.company ? `At ${e.company} I ${t}.` : `As ${withArticle(e.role)} I ${t}.`);
      } else {
        const lead = `I ${e.current ? 'work' : 'worked'} as ${e.role ? withArticle(e.role) : 'part of the team'}${e.company ? ` at ${e.company}` : ''}`;
        out.push(c.verb ? `${lead}, where I ${t}.` : `${lead}. My work there covered ${t}.`);
      }
    }
  }
  if (style === 'full') out.push(`I ${e.current ? 'work' : 'worked'} as ${e.role ? withArticle(e.role) : 'part of the team'}${e.company ? ` at ${e.company}` : ''}.`);
  return out;
}

function projectLines(p: OutreachFact, also: boolean): string[] {
  const out: string[] = [];
  const i = also ? 'I also' : 'I';
  for (const point of p.points.slice(0, 2)) {
    const c = toClause(point);
    const named = extractSkills(point);
    const tech = p.tech.filter((t) => !named.some((n) => sameSkill(n, t))).slice(0, 3);
    const stack = tech.length ? ` (${tech.join(', ')})` : '';
    for (const t of shorter(c.text)) out.push(c.verb ? `For my project ${p.title}${stack}, I ${t}.` : `${i} built ${p.title}${stack}: ${uncapArticle(t)}.`);
  }
  const stack = p.tech.length ? ` with ${p.tech.slice(0, 3).join(', ')}` : '';
  out.push(`${i} built ${p.title}${stack}.`);
  return out;
}

// ---- wording ------------------------------------------------------------------------------------------------------

function describeTarget(params: OutreachDraftParams): { target: string; specific: boolean; short: string } {
  const role = params.roleTitle?.trim().replace(/\s+(?:roles?|positions?)$/i, '');
  const company = params.company?.trim();
  const hasPost = Boolean(params.context?.trim()) && params.contextKind !== 'NONE' && params.contextKind !== undefined;
  if (role && (company || hasPost)) {
    return { target: `the ${role} role${company ? ` at ${company}` : ''}`, specific: true, short: `the ${role} role` };
  }
  if (role) return { target: `${role} roles`, specific: false, short: `${role} roles` };
  if (company) return { target: `opportunities at ${company}`, specific: false, short: `roles at ${company}` };
  return { target: 'open roles on your team', specific: false, short: 'open roles' };
}

/** True when the post itself talks about this role, so "your post about the X role" is a fact and not a guess. */
function postIsAboutRole(params: OutreachDraftParams): boolean {
  const ctx = new Set(words(params.context || ''));
  const role = words(params.roleTitle || '');
  return role.length > 0 && role.filter((w) => ctx.has(w)).length >= Math.ceil(role.length / 2);
}

function openerFor(params: OutreachDraftParams): string {
  const { target, specific } = describeTarget(params);
  switch (params.intent) {
    case 'REFERRAL':
      return `${specific ? "I'm applying for" : "I'm looking for"} ${target} and wanted to ask if you would be open to referring me.`;
    case 'FOLLOW_UP':
      return `I'm following up on my earlier message about ${target}.`;
    case 'THANK_YOU':
      return `Thank you for speaking with me about ${target}.`;
    case 'REPLY':
      return `Thanks for your message about ${target}.`;
    default:
      if (params.contextKind === 'POST' && params.context?.trim()) {
        if (postIsAboutRole(params)) return `I saw your post about ${target}.`;
        // The post does not name this role, so do not write as if it did.
        const role = params.roleTitle?.trim();
        const at = params.company?.trim() ? ` at ${params.company.trim()}` : '';
        return role ? `I saw your post, and I'm looking for ${role} roles${at}.` : `I saw your post and I'm interested in ${target}.`;
      }
      if (specific) return `I'm applying for ${target}.`;
      return `${params.roleTitle?.trim() ? "I'm looking for" : "I'm interested in"} ${target}.`;
  }
}

function pickAllowed(options: string[], banned: string[] | undefined): string {
  return options.find((o) => checkStyle(o, { bannedPhrases: banned, checkRhythm: false }).phrases.length === 0) ?? options[options.length - 1];
}

function askFor(params: OutreachDraftParams): string {
  const { specific } = describeTarget(params);
  const banned = params.profile.preferences?.writing?.bannedPhrases;
  const cold = specific
    ? ['Could I share my resume, or get a pointer to the right person for this role?', 'Who is the best person to speak to about this role?']
    : ['Is your team hiring for this, or is there someone else I should contact?', 'Who is the best person to speak to about this?'];
  switch (params.intent) {
    case 'REFERRAL':
      return pickAllowed(['I can send two lines you could forward. No problem at all if not.', 'I can send a short blurb to forward.'], banned);
    case 'FOLLOW_UP':
      return pickAllowed(['Is there anything else I can send that would help?', 'Can I send anything else?'], banned);
    case 'THANK_YOU':
      return pickAllowed(["I'm keen to continue, and I can send anything else you need.", 'Please tell me if you need anything else.'], banned);
    case 'REPLY':
      return pickAllowed(['I can share my resume or anything else you need.', 'Tell me what else you need from me.'], banned);
    default:
      return pickAllowed(params.tone === 'friendly' && specific ? ['Could I send you my resume, or is there someone better to talk to about this role?', ...cold] : cold, banned);
  }
}

/** Evidence in the order it should be used: the entry that fits this role best comes first. */
function rankEvidence(experiences: OutreachFact[], projects: OutreachFact[]): { exp?: OutreachFact; projects: OutreachFact[]; projectFirst: boolean } {
  const bestProject = projects[0];
  // An unrelated job says less than a related project.
  const exp = experiences[0] && !(experiences[0].score <= 0 && bestProject && bestProject.score > 0) ? experiences[0] : undefined;
  const related = projects.filter((p) => p.score > 0);
  return { exp, projects: related.length ? related : projects, projectFirst: Boolean(exp && bestProject && bestProject.score > exp.score * 1.5) };
}

export function buildTemplateOutreach(params: OutreachDraftParams): OutreachDraft {
  const { skills, headline, experiences, projects: allProjects } = pickOutreachFacts(params);
  const profile = params.profile;
  const name = profile.fullName || '';
  const hi = firstName(params.recruiterName) ? `Hi ${firstName(params.recruiterName)},` : 'Hi,';
  const { exp, projects, projectFirst } = rankEvidence(experiences, allProjects);
  const opener = openerFor(params);
  const ask = askFor(params);
  const introduces = !params.intent || params.intent === 'COLD' || params.intent === 'REFERRAL';
  const years = profile.experienceYears ?? 0;
  /** After "Hi Priya, " the sentence continues in lower case. */
  const openerInline = /^I\b/.test(opener) ? opener : opener[0].toLowerCase() + opener.slice(1);
  const about = !introduces ? '' : headline ? `I'm ${withArticle(headline)}.` : years >= 1 ? `I have ${years} years of experience.`.replace(/^I have 1 years/, 'I have 1 year') : '';
  const skillLine = skills.length ? `I work with ${skills.join(', ')}.` : '';

  if (params.channel === 'LINKEDIN') {
    const limit = linkedinLimit(params);
    if (limit <= LINKEDIN_NOTE_MAX) {
      const safe = params.maxChars ? limit : Math.min(limit, LINKEDIN_NOTE_SAFE);
      const noteAsk = pickAllowed(introduces ? ['Would love to connect.', 'Could we connect?'] : [ask, 'Could we connect?'], profile.preferences?.writing?.bannedPhrases);
      const { short } = describeTarget(params);
      const proofs = [
        ...(projectFirst ? projectLines(projects[0], false) : []),
        ...(exp ? experienceLines(exp, 'short') : []),
        ...(projects[0] && !projectFirst ? projectLines(projects[0], false) : []),
        skills.length ? `I work with ${skills.slice(0, 2).join(' and ')}.` : '',
        about,
        '',
      ];
      const openers = [openerInline, `I'm interested in ${short}.`];
      const candidates = openers.flatMap((o) => proofs.map((p) => [hi, o, p, noteAsk].filter(Boolean).join(' ')));
      const best =
        candidates.find((c) => c.length <= safe) ??
        candidates.find((c) => c.length <= limit) ??
        [`${hi} ${noteAsk}`, noteAsk, 'Could we connect?'].find((c) => c.length <= limit);
      return { subject: '', body: best ?? 'Could we connect?' };
    }

    const expOptions = exp && (introduces || !projectFirst) ? experienceLines(exp, 'full') : [''];
    // A follow-up, thank-you or reply carries one piece of evidence, not a pitch.
    const oneProof = !introduces && exp;
    const projOptions = projects[0] && !(oneProof && !projectFirst) ? projectLines(projects[0], Boolean(exp) && !projectFirst) : [''];
    const second = projects[1] && introduces && !exp ? projectLines(projects[1], true) : [''];
    const signoff = name ? `Thanks,\n${name}` : 'Thanks';
    const compose = (e: string, p: string, s: string) =>
      [`${hi} ${[openerInline, about].filter(Boolean).join(' ')}`, ...(projectFirst && introduces ? [p, s, e] : [e, p, s]), !e && !p ? skillLine : '', ask, signoff]
        .filter(Boolean)
        .join('\n\n');
    // Richest first: full evidence, then shorter clauses, then without the second and first project.
    const variants = [
      ...second.map((s) => compose(expOptions[0], projOptions[0], s)),
      ...projOptions.map((p) => compose(expOptions[0], p, '')),
      ...expOptions.map((e) => compose(e, projOptions[projOptions.length - 1], '')),
      ...expOptions.map((e) => compose(e, '', '')),
      compose('', '', ''),
      [`${hi} ${openerInline}`, ask, signoff].join('\n\n'),
    ];
    const body = variants.find((v) => v.length <= limit) ?? `${hi} ${ask}`;
    return { subject: '', body };
  }

  // ---- email ------------------------------------------------------------------------------------------------------
  const role = params.roleTitle?.trim();
  const company = params.company?.trim();
  const about1 = role ? `${role}${company ? ` at ${company}` : ''}` : company ? `opportunities at ${company}` : 'open roles';
  const from = name ? ` - ${name}` : '';
  const subject =
    params.intent === 'FOLLOW_UP'
      ? `Following up: ${about1}${from}`
      : params.intent === 'THANK_YOU'
        ? `Thank you: ${about1}${from}`
        : params.intent === 'REFERRAL'
          ? `Referral request: ${about1}${from}`
          : params.intent === 'REPLY'
            ? `Re: ${about1}`
            : role
              ? `Application for ${about1}${from}`
              : `Interested in ${about1}${from}`;
  const fit = (lines: string[], max: number) => lines.find((l) => l.length <= max) ?? lines[lines.length - 1] ?? '';
  const expShort = exp ? experienceLines(exp, 'short') : [];
  const expLine = exp ? fit(expShort.length ? expShort : experienceLines(exp, 'full'), 260) : '';
  const projLine = projects[0] ? fit(projectLines(projects[0], Boolean(exp) && introduces && !projectFirst), 240) : '';
  const evidence = introduces ? (projectFirst ? [projLine, expLine] : [expLine, projLine]) : [projectFirst || !expLine ? projLine : expLine];
  const middle = evidence.filter(Boolean).join(' ') || skillLine;
  const emailAsk =
    params.intent === 'REFERRAL'
      ? `I have attached my resume. ${ask}`
      : introduces
        ? `I have attached my resume. ${pickAllowed(['If this looks like a fit, could we set up a short call, or could you point me to the right person?', 'Who is the best person to speak to about this?'], profile.preferences?.writing?.bannedPhrases)}`
        : ask;
  const signature =
    profile.preferences?.writing?.signature?.trim() ||
    ['Best regards,', name, [profile.phone, profile.email].filter(Boolean).join(' | '), profile.linkedinUrl ? `LinkedIn: ${profile.linkedinUrl}` : '']
      .filter(Boolean)
      .join('\n');
  const body = [hi, [opener, about].filter(Boolean).join(' '), middle, emailAsk, signature].filter(Boolean).join('\n\n').trim();
  return { subject, body };
}

/** Other subjects the user can switch to, made only of the inputs and skills the candidate has. */
export function templateSubjects(params: OutreachDraftParams, first: string): string[] {
  if (params.channel !== 'EMAIL') return [];
  const role = params.roleTitle?.trim();
  const introduces = !params.intent || params.intent === 'COLD' || params.intent === 'REFERRAL';
  if (!role || !introduces) return first ? [first] : [];
  const at = `${role}${params.company?.trim() ? ` at ${params.company.trim()}` : ''}`;
  const skills = pickOutreachFacts(params).skills.slice(0, 2).join(' and ');
  return [first, skills ? `${at}: ${skills} experience` : '', `Question about the ${role} role`].filter((s) => s && s.length <= 90);
}
