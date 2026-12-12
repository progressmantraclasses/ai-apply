import type { ParsedResumeData } from '@applypilot/shared-types';
import { extractSkillsFromText, findUngroundedClaims, type AIProvider } from '../ai/ai-provider';
import { sanitizeUntrusted, wrapUntrusted } from '../common/ai-guard';

export interface TailorJob {
  title: string;
  company: string;
  description: string;
}

export interface TailorChange {
  section: 'summary' | 'skills' | 'experience' | 'project';
  label: string;
  before: string;
  after: string;
}

export interface TailorResult {
  data: ParsedResumeData;
  changes: TailorChange[];
  /** Rewrites the model produced that were rejected because they added facts not in the original resume. */
  rejected: string[];
  provider: string;
  model: string;
}

export const TAILOR_SYSTEM =
  'You tailor an existing resume to a job description. You only rephrase, reorder and emphasise facts that already exist in the resume. You never add employers, titles, dates, degrees, projects, skills, tools, numbers or results that are not in the resume. Return only the requested JSON.';

export function buildTailorPrompt(data: ParsedResumeData, job: TailorJob, matchedSkills: string[], missingSkills: string[]): string {
  const slim = {
    summary: data.summary ?? '',
    skills: data.skills,
    experiences: data.experiences.map((e) => ({ company: e.company, designation: e.designation, description: e.description ?? '' })),
    projects: (data.projects ?? []).map((p) => ({ title: p.title, technologies: p.technologies ?? [], description: p.description ?? '' })),
  };
  return [
    'Rewrite the resume content for the target job. Output JSON exactly:',
    '{"summary": string, "skills": string[], "experiences": [{"company": string, "designation": string, "description": string}], "projects": [{"title": string, "description": string}]}',
    'RULES:',
    '1. Keep every experience and project exactly as listed (same company/designation/title); only rewrite the description text.',
    '2. Descriptions: 2-4 short bullet lines separated by "\\n", each starting with a strong action verb, using the JD\'s own keywords ONLY where the candidate genuinely did that work. Keep every number/metric already present; never add new numbers.',
    '3. Do NOT mention tools, technologies or skills that are not already in the resume, even if the JD asks for them. Missing JD skills are listed only so you can avoid claiming them.',
    '4. skills: the SAME skills as in the resume (no new ones), reordered with the JD-relevant ones first.',
    '5. summary: 2 sentences aimed at this role, built only from resume facts.',
    `Job: ${JSON.stringify({ title: job.title, company: job.company })}`,
    `JD-matched skills: ${JSON.stringify(matchedSkills)}`,
    `JD skills the candidate LACKS (do not claim): ${JSON.stringify(missingSkills)}`,
    `JobDescription: ${wrapUntrusted('job_description', job.description, 6000)}`,
    `Resume: ${JSON.stringify(slim).slice(0, 9000)}`,
  ].join('\n');
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const text = (v: unknown, max: number): string => (typeof v === 'string' ? sanitizeUntrusted(v, max).text.replace(/\r/g, '').trim() : '');

function grounded(candidate: string, original: ParsedResumeData): boolean {
  if (!candidate) return false;
  // Re-use the outreach grounding check: numbers and known tech names must already exist in the original resume.
  return (
    findUngroundedClaims(candidate, { channel: 'EMAIL', tone: 'concise', profile: {} as never, resumeData: original }).length === 0
  );
}

/**
 * Merge an LLM rewrite into the original resume under hard rules:
 * identity fields (company, title, dates, education, contact) never change, skills can only be re-ordered,
 * and any rewritten text that introduces a new number or technology is discarded in favour of the original.
 */
export function mergeTailored(original: ParsedResumeData, raw: unknown): { data: ParsedResumeData; changes: TailorChange[]; rejected: string[] } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const changes: TailorChange[] = [];
  const rejected: string[] = [];

  let summary = original.summary;
  const newSummary = text(o.summary, 600);
  if (newSummary && newSummary !== (original.summary ?? '')) {
    if (grounded(newSummary, original)) {
      summary = newSummary;
      changes.push({ section: 'summary', label: 'Summary', before: original.summary ?? '', after: newSummary });
    } else rejected.push('summary');
  }

  const originalSkills = original.skills ?? [];
  const byKey = new Map(originalSkills.map((s) => [norm(s), s]));
  const ordered: string[] = [];
  for (const s of Array.isArray(o.skills) ? o.skills : []) {
    const hit = typeof s === 'string' ? byKey.get(norm(s)) : undefined;
    if (hit && !ordered.includes(hit)) ordered.push(hit);
  }
  const skills = [...ordered, ...originalSkills.filter((s) => !ordered.includes(s))];
  if (skills.join('|') !== originalSkills.join('|')) {
    changes.push({ section: 'skills', label: 'Skill order', before: originalSkills.join(', '), after: skills.join(', ') });
  }

  const rawExp = Array.isArray(o.experiences) ? (o.experiences as Array<Record<string, unknown>>) : [];
  const experiences = original.experiences.map((e) => {
    const hit = rawExp.find((r) => norm(String(r?.company ?? '')) === norm(e.company) && norm(String(r?.designation ?? '')) === norm(e.designation));
    const desc = text(hit?.description, 1500);
    if (!desc || desc === (e.description ?? '').trim()) return e;
    if (!grounded(desc, original)) {
      rejected.push(`experience:${e.company}`);
      return e;
    }
    changes.push({ section: 'experience', label: `${e.designation} at ${e.company}`, before: e.description ?? '', after: desc });
    return { ...e, description: desc };
  });

  const rawProj = Array.isArray(o.projects) ? (o.projects as Array<Record<string, unknown>>) : [];
  const projects = (original.projects ?? []).map((p) => {
    const hit = rawProj.find((r) => norm(String(r?.title ?? '')) === norm(p.title));
    const desc = text(hit?.description, 1000);
    if (!desc || desc === (p.description ?? '').trim()) return p;
    if (!grounded(desc, original)) {
      rejected.push(`project:${p.title}`);
      return p;
    }
    changes.push({ section: 'project', label: p.title, before: p.description ?? '', after: desc });
    return { ...p, description: desc };
  });

  return { data: { ...original, summary, skills, experiences, projects, parsedBy: original.parsedBy }, changes, rejected };
}

export async function tailorResume(
  provider: AIProvider,
  original: ParsedResumeData,
  job: TailorJob,
): Promise<TailorResult> {
  const jdSkills = extractSkillsFromText(job.description);
  const have = new Set([...original.skills, ...(original.projects ?? []).flatMap((p) => p.technologies ?? [])].map((s) => s.toLowerCase()));
  const matched = jdSkills.filter((s) => have.has(s.toLowerCase()));
  const missing = jdSkills.filter((s) => !have.has(s.toLowerCase()));
  const out = await provider.generateJson({
    system: TAILOR_SYSTEM,
    prompt: buildTailorPrompt(original, job, matched, missing),
    maxTokens: 3500,
    timeoutMs: 60000,
  });
  const merged = mergeTailored(original, out.data);
  return { ...merged, provider: out.provider, model: out.model };
}
