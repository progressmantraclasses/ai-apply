import type { CandidateProfileDto, ParsedResumeData } from '@applypilot/shared-types';
import { compactJson, type AIProvider } from '../ai/ai-provider';
import { sanitizeUntrusted, wrapUntrusted } from '../common/ai-guard';
import { type FactBank, buildFactBank, norm as factNorm, tokenize } from '../ai/quality/fact-bank';
import { checkGrounding } from '../ai/quality/grounding';
import { simplifyWords, styleGuide } from '../ai/quality/humanizer';
import { TASK_CONFIG, runQualityLoop } from '../ai/quality/pipeline';
import { canonicalSkill, extractJdKeywords, extractSkills, sameSkill } from '../ai/quality/skills';
import { type AtsReport, scoreAts } from './ats-score';

export interface TailorJob {
  title: string;
  company: string;
  description: string;
}

export interface TailorChange {
  section: 'summary' | 'skills' | 'experience' | 'project' | 'certifications' | 'achievements' | 'projects-order';
  label: string;
  before: string;
  after: string;
  /** Why this change helps, shown next to the diff. */
  reason?: string;
}

export interface TailorResult {
  data: ParsedResumeData;
  changes: TailorChange[];
  /** Rewrites the model produced that were rejected because they added facts not in the original resume. */
  rejected: string[];
  provider: string;
  model: string;
  ats?: { before: AtsReport; after: AtsReport };
  attempts?: number;
}

export const TAILOR_SYSTEM =
  'You tailor an existing resume to a job description. You only rephrase, reorder and emphasise facts that already exist in the resume. You never add employers, titles, dates, degrees, projects, skills, tools, numbers or results that are not in the resume. Return only the requested JSON.';

const text = (v: unknown, max: number): string => (typeof v === 'string' ? sanitizeUntrusted(v, max).text.replace(/\r/g, '').trim() : '');
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Words in the description the model must not echo as claims about the candidate. */
export function buildTailorPrompt(
  data: ParsedResumeData,
  job: TailorJob,
  matchedSkills: string[],
  missingSkills: string[],
  opts: { voice?: string; critique?: string; previousRejected?: string[] } = {},
): string {
  const slim = {
    summary: data.summary ?? '',
    skills: data.skills,
    experiences: data.experiences.map((e) => ({ company: e.company, designation: e.designation, dates: [e.startDate, e.isCurrent ? 'Present' : e.endDate].filter(Boolean).join(' - '), description: e.description ?? '' })),
    projects: (data.projects ?? []).map((p) => ({ title: p.title, technologies: p.technologies ?? [], description: p.description ?? '' })),
  };
  const kw = extractJdKeywords(job.description);
  return [
    'Rewrite the resume content for the target job. Output JSON exactly:',
    '{"summary": string, "skills": string[], "experiences": [{"company": string, "designation": string, "description": string}], "projects": [{"title": string, "description": string}]}',
    'RULES:',
    '1. Keep every experience and project exactly as listed (same company/designation/title); only rewrite the description text.',
    '2. Descriptions are bullet lines separated by "\\n": 3-5 bullets for the most recent role, 2-4 for older roles and projects. Each bullet is ONE line (max ~28 words) in the form: strong action verb + what you did + how/with which tool + the result. Reuse the JD\'s exact keyword wording ONLY where the candidate genuinely did that work.',
    '3. Keep every number and metric exactly as written. NEVER add a number, percentage, team size, user count or outcome that is not already in the resume. If a bullet has no result, do not make one up; describe scope and tools instead.',
    '4. Do NOT mention tools, technologies or skills that are not in the resume, even if the JD asks for them. Do not raise seniority (no "Senior/Lead" unless the resume says so) and do not claim leadership, ownership or scale the resume does not state.',
    '5. skills: the SAME skills as in the resume (no new ones), JD-relevant ones first. Use the JD\'s spelling of a skill when it is the same thing (e.g. "Node.js" if the JD says Node.js).',
    '6. summary: 2-3 sentences for this role, from resume facts only: who the candidate is (title + years if stated), the 1-2 strongest relevant proofs, and the stack. No clichés, no first-person "I".',
    '7. Drop weak or irrelevant bullets by leaving them out of the rewrite rather than padding.',
    styleGuide(opts.voice),
    opts.critique ? `A PREVIOUS ATTEMPT WAS PARTLY REJECTED. Fix this: ${opts.critique}${opts.previousRejected?.length ? ` (rejected: ${opts.previousRejected.join(', ')})` : ''}` : '',
    `Job: ${JSON.stringify({ title: job.title, company: job.company })}`,
    `JD must-have keywords: ${JSON.stringify(kw.mustHave.slice(0, 15))}`,
    `JD-matched skills the candidate HAS: ${JSON.stringify(matchedSkills)}`,
    `JD skills the candidate LACKS (do not claim): ${JSON.stringify(missingSkills)}`,
    `JobDescription: ${wrapUntrusted('job_description', job.description, 6000)}`,
    `Resume: ${wrapUntrusted('resume_data', compactJson(slim, 9000), 9200)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function groundedIn(candidate: string, bank: FactBank): boolean {
  if (!candidate) return false;
  return checkGrounding(candidate, bank).ok;
}

const bulletCount = (s: string) => s.split(/\n+/).filter((l) => l.trim()).length;
const longestBullet = (s: string) => Math.max(0, ...s.split(/\n+/).map((l) => l.split(/\s+/).filter(Boolean).length));

/** Cleans a rewritten description: plain-word swaps, bullet markers, and a hard cap on bullet count. */
function cleanDescription(desc: string): string {
  return simplifyWords(desc)
    .split(/\n+/)
    .map((l) => l.replace(/^[-*•·]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 6)
    .join('\n');
}

function relevance(item: { title: string; description?: string | null; technologies?: string[] }, jdTokens: Set<string>, jdSkills: string[]): number {
  const toks = tokenize(`${item.title} ${item.description ?? ''}`);
  let score = 0;
  for (const t of toks) if (jdTokens.has(t)) score += 1;
  const skills = [...(item.technologies ?? []), ...extractSkills(`${item.title} ${item.description ?? ''}`)];
  for (const k of jdSkills) if (skills.some((s) => sameSkill(s, k))) score += 4;
  return score;
}

/**
 * Merge an LLM rewrite into the original resume under hard rules:
 * identity fields (company, title, dates, education, contact) never change, skills can only be re-ordered or
 * respelled to the same canonical skill, and any rewritten text that introduces a new number, tool, employer or
 * leadership claim is discarded in favour of the original.
 */
export function mergeTailored(
  original: ParsedResumeData,
  raw: unknown,
  extra?: { profile?: Partial<CandidateProfileDto> | null; job?: TailorJob },
): { data: ParsedResumeData; changes: TailorChange[]; rejected: string[] } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const changes: TailorChange[] = [];
  const rejected: string[] = [];
  // The bank is built from the original resume (+ profile facts the user entered): it is the only source of truth.
  const bank = buildFactBank({ profile: extra?.profile ?? undefined, resumeData: original });
  const jd = extra?.job ? extractJdKeywords(extra.job.description) : null;

  let summary = original.summary;
  const newSummary = simplifyWords(text(o.summary, 700));
  if (newSummary && newSummary !== (original.summary ?? '')) {
    if (groundedIn(newSummary, bank)) {
      summary = newSummary;
      changes.push({ section: 'summary', label: 'Summary', before: original.summary ?? '', after: newSummary, reason: 'Aimed at this role using only facts from your resume' });
    } else rejected.push('summary');
  }

  const originalSkills = original.skills ?? [];
  const byKey = new Map(originalSkills.map((s) => [norm(s), s]));
  const ordered: string[] = [];
  for (const s of Array.isArray(o.skills) ? o.skills : []) {
    const hit = typeof s === 'string' ? byKey.get(norm(s)) : undefined;
    if (hit && !ordered.includes(hit)) ordered.push(hit);
  }
  let skills = [...ordered, ...originalSkills.filter((s) => !ordered.includes(s))];
  // Same skill, JD's spelling ("Node" -> "Node.js", "postgres" -> "PostgreSQL"): helps exact-match ATS filters.
  if (jd) {
    skills = skills.map((s) => {
      const canon = canonicalSkill(s);
      return canon && canon !== s && jd.all.includes(canon) ? canon : s;
    });
    // JD-relevant skills first (deterministic, so the order is right even if the model ignored the instruction).
    const rel = (s: string) => (jd.mustHave.some((k) => sameSkill(k, s)) ? 0 : jd.niceToHave.some((k) => sameSkill(k, s)) ? 1 : 2);
    skills = skills.map((s, i) => ({ s, i })).sort((a, b) => rel(a.s) - rel(b.s) || a.i - b.i).map((x) => x.s);
  }
  if (skills.join('|') !== originalSkills.join('|')) {
    changes.push({ section: 'skills', label: 'Skills', before: originalSkills.join(', '), after: skills.join(', '), reason: 'JD-relevant skills first, in the JD\'s spelling' });
  }

  const rawExp = Array.isArray(o.experiences) ? (o.experiences as Array<Record<string, unknown>>) : [];
  const experiences = original.experiences.map((e) => {
    const hit = rawExp.find((r) => norm(String(r?.company ?? '')) === norm(e.company) && norm(String(r?.designation ?? '')) === norm(e.designation));
    const desc = cleanDescription(text(hit?.description, 1500));
    if (!desc || desc === (e.description ?? '').trim()) return e;
    if (bulletCount(desc) > 6 || longestBullet(desc) > 45 || !groundedIn(desc, bank)) {
      rejected.push(`experience:${e.company}`);
      return e;
    }
    changes.push({ section: 'experience', label: `${e.designation} at ${e.company}`, before: e.description ?? '', after: desc, reason: 'Action-first bullets using the JD\'s wording where it is true for you' });
    return { ...e, description: desc };
  });

  const rawProj = Array.isArray(o.projects) ? (o.projects as Array<Record<string, unknown>>) : [];
  let projects = (original.projects ?? []).map((p) => {
    const hit = rawProj.find((r) => norm(String(r?.title ?? '')) === norm(p.title));
    const desc = cleanDescription(text(hit?.description, 1000));
    if (!desc || desc === (p.description ?? '').trim()) return p;
    if (bulletCount(desc) > 6 || longestBullet(desc) > 45 || !groundedIn(desc, bank)) {
      rejected.push(`project:${p.title}`);
      return p;
    }
    changes.push({ section: 'project', label: p.title, before: p.description ?? '', after: desc, reason: 'Clearer scope and tools, same facts' });
    return { ...p, description: desc };
  });

  // Most relevant projects first (stable): deterministic, no model involved.
  if (jd && projects.length > 1) {
    const jdTokens = new Set(tokenize(`${extra?.job?.title ?? ''} ${extra?.job?.description ?? ''}`));
    const sorted = projects
      .map((p, i) => ({ p, i, r: relevance({ title: p.title, description: p.description, technologies: p.technologies }, jdTokens, jd.mustHave) }))
      .sort((a, b) => b.r - a.r || a.i - b.i)
      .map((x) => x.p);
    if (sorted.map((p) => p.title).join('|') !== projects.map((p) => p.title).join('|')) {
      changes.push({ section: 'projects-order', label: 'Project order', before: projects.map((p) => p.title).join(', '), after: sorted.map((p) => p.title).join(', '), reason: 'Most relevant project first' });
      projects = sorted;
    }
  }

  // Add real certifications / achievements from the profile that the resume does not show yet (selected, never written).
  let certifications = original.certifications;
  let achievements = original.achievements;
  const resumeCorpus = factNorm(JSON.stringify(original));
  if (extra?.profile && jd) {
    const jdTokens = new Set(tokenize(extra.job?.description ?? ''));
    const pick = <T,>(items: T[], label: (x: T) => string, max: number) =>
      items
        .filter((x) => !resumeCorpus.includes(factNorm(label(x))))
        .map((x) => ({ x, r: tokenize(label(x)).filter((t) => jdTokens.has(t)).length }))
        .sort((a, b) => b.r - a.r)
        .slice(0, max)
        .map((y) => label(y.x));
    const certs = pick(extra.profile.certifications ?? [], (c) => [c.name, c.issuer].filter(Boolean).join(' - '), 3);
    if (certs.length) {
      certifications = [...(original.certifications ?? []), ...certs];
      changes.push({ section: 'certifications', label: 'Certifications', before: (original.certifications ?? []).join('; '), after: certifications.join('; '), reason: 'Added from your profile' });
    }
    const wins = pick(extra.profile.achievements ?? [], (a) => [a.title, a.description].filter(Boolean).join(': '), 3);
    if (wins.length) {
      achievements = [...(original.achievements ?? []), ...wins];
      changes.push({ section: 'achievements', label: 'Achievements', before: (original.achievements ?? []).join('; '), after: achievements.join('; '), reason: 'Added from your profile' });
    }
  }

  return {
    data: { ...original, summary, skills, experiences, projects, certifications, achievements, parsedBy: original.parsedBy },
    changes,
    rejected,
  };
}

export async function tailorResume(
  provider: AIProvider,
  original: ParsedResumeData,
  job: TailorJob,
  opts: { profile?: Partial<CandidateProfileDto> | null } = {},
): Promise<TailorResult> {
  const kw = extractJdKeywords(job.description);
  const have = [...original.skills, ...(original.projects ?? []).flatMap((p) => p.technologies ?? []), ...extractSkills(JSON.stringify(original))];
  const matched = kw.all.filter((k) => have.some((h) => sameSkill(h, k)));
  const missing = kw.all.filter((k) => !have.some((h) => sameSkill(h, k)));
  const voice = opts.profile?.preferences?.writing?.voice;
  let meta = { provider: provider.providerName, model: provider.modelName };

  type Merged = ReturnType<typeof mergeTailored>;
  const loop = await runQualityLoop<Merged>({
    maxAttempts: 2,
    generate: async (critique, previous) => {
      const out = await provider.generateJson({
        system: TAILOR_SYSTEM,
        prompt: buildTailorPrompt(original, job, matched, missing, { voice, critique, previousRejected: previous?.rejected }),
        ...TASK_CONFIG.resume,
      });
      meta = { provider: out.provider, model: out.model };
      return mergeTailored(original, out.data, { profile: opts.profile, job });
    },
    // Rejected rewrites fall back to the original text, so they are a quality loss (one retry), not a failure.
    evaluate: (merged) => ({
      hard: [],
      soft: merged.rejected.length ? [`${merged.rejected.length} rewrite(s) rejected`] : [],
      critique: merged.rejected.length
        ? 'Some rewrites added numbers, tools, employers or leadership that are not in the resume. Keep only facts that appear in the resume.'
        : '',
    }),
  });
  // `result` is non-null whenever there are no hard issues, which is always the case here.
  const merged = loop.result as Merged;
  const before = scoreAts(original, job.description, job.title);
  const after = scoreAts(merged.data, job.description, job.title);
  return { ...merged, ...meta, ats: { before, after }, attempts: loop.trace.attempts };
}
