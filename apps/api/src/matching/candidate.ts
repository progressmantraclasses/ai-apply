import { parseFlexibleDate } from '@applypilot/ats-adapters';
import type { CandidatePreferences, ParsedResumeData } from '@applypilot/shared-types';
import { TECH_CATEGORIES, extractSkills } from '../ai/quality/skills';
import { isRealRole } from './scoring';

interface ExperienceLike {
  designation?: string | null;
  employmentType?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  isCurrent?: boolean | null;
  description?: string | null;
}

export interface CandidateSource {
  experienceYears?: number | null;
  currentDesignation?: string | null;
  location?: string | null;
  preferences?: unknown;
  skills: Array<{ name: string }>;
  experiences?: ExperienceLike[];
  educations?: Array<{ endDate?: string | null }>;
  projects?: Array<{ technologies?: unknown; description?: string | null }>;
}

const isInternship = (e: ExperienceLike) => /\b(intern|internship|trainee|apprentice)\b/i.test(`${e.designation ?? ''} ${e.employmentType ?? ''}`);

/** Months since year 0; a missing month counts as January for a start and is good enough for a yearly total. */
function toMonths(raw: string | null | undefined, now: Date): number | null {
  const d = parseFlexibleDate(raw);
  if (!d) return null;
  if (d.present) return now.getFullYear() * 12 + now.getMonth();
  return d.year ? d.year * 12 + (d.month ? d.month - 1 : 0) : null;
}

/** Full-time years from dated jobs, with overlapping jobs counted once. Null when no job has usable dates. */
function yearsFromExperiences(experiences: ExperienceLike[], now: Date): number | null {
  const spans = experiences
    .filter((e) => !isInternship(e))
    .map((e) => [toMonths(e.startDate, now), e.isCurrent ? toMonths('Present', now) : toMonths(e.endDate, now)] as const)
    .filter((s): s is readonly [number, number] => s[0] !== null && s[1] !== null && s[1] >= s[0])
    .sort((a, b) => a[0] - b[0]);
  if (!spans.length) return null;
  let total = 0;
  let end = -Infinity;
  for (const [from, to] of spans) {
    total += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return Math.round((total / 12) * 10) / 10;
}

/**
 * Years of experience: what the user entered, else what the resume says, else worked out from dated jobs. Someone with
 * no full-time job who is studying, graduated recently, or has only interned counts as a fresher (0). Null = unknown.
 */
export function resolveExperienceYears(profile: CandidateSource, resume?: Partial<ParsedResumeData> | null, now = new Date()): number | null {
  if (profile.experienceYears != null) return profile.experienceYears;
  if (resume?.experienceYears != null) return resume.experienceYears;
  const experiences = profile.experiences?.length ? profile.experiences : (resume?.experiences ?? []);
  const fromDates = yearsFromExperiences(experiences, now);
  if (fromDates !== null) return fromDates;
  if (experiences.some((e) => !isInternship(e))) return null;

  const prefs = profile.preferences as CandidatePreferences | null | undefined;
  const educations = profile.educations?.length ? profile.educations : (resume?.educations ?? []);
  const endYears = educations.map((e) => parseFlexibleDate(e.endDate)).map((d) => (d?.present ? now.getFullYear() : (d?.year ?? null)));
  const gradYear = prefs?.academics?.batchYear ?? Math.max(...endYears.map((y) => y ?? 0), 0);
  if (experiences.length || gradYear >= now.getFullYear() - 1 || /\b(student|fresher|graduate)\b/i.test(profile.currentDesignation ?? '')) return 0;
  return null;
}

/** Skill list from the profile and resume, plus technical skills shown in the person's own job and project entries. */
export function resolveSkills(profile: CandidateSource, resume?: Partial<ParsedResumeData> | null): string[] {
  const listed = [...profile.skills.map((s) => s.name), ...(Array.isArray(resume?.skills) ? resume.skills : [])];
  const evidence = [
    ...(profile.experiences ?? []).map((e) => e.description),
    ...(resume?.experiences ?? []).map((e) => e.description),
    ...[...(profile.projects ?? []), ...(resume?.projects ?? [])].flatMap((p) => [
      Array.isArray(p.technologies) ? p.technologies.filter((t): t is string => typeof t === 'string').join(', ') : '',
      p.description,
    ]),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 20_000);
  const byKey = new Map<string, string>();
  for (const s of [...listed, ...extractSkills(evidence, { categories: TECH_CATEGORIES })]) {
    const key = typeof s === 'string' ? s.trim().toLowerCase() : '';
    if (key && !byKey.has(key)) byKey.set(key, s.trim());
  }
  return [...byKey.values()];
}

/** Most recent job title that names a field of work ("Student" does not). */
export function resolveDesignation(profile: CandidateSource, resume?: Partial<ParsedResumeData> | null): string | null {
  const current = [...(profile.experiences ?? []), ...(resume?.experiences ?? [])].sort((a, b) => Number(b.isCurrent ?? false) - Number(a.isCurrent ?? false));
  return [profile.currentDesignation, resume?.currentDesignation, ...current.map((e) => e.designation)].find((d) => isRealRole(d)) ?? null;
}

/** Title fragments used to find older postings in the candidate's field, not only those with the exact target phrase. */
const FAMILY_TITLE_TERMS: Record<string, string[]> = {
  software: ['software', 'developer', 'backend', 'frontend', 'full stack'],
  data: ['data analyst', 'data scien', 'data engineer', 'machine learning', 'business analyst'],
  devops: ['devops', 'site reliability', 'cloud engineer'],
  qa: ['qa ', 'quality', 'test engineer', 'sdet'],
  security: ['security'],
  design: ['designer', 'ui/ux'],
  product: ['product manager', 'project manager'],
  hr: ['human resource', 'hr ', 'recruit', 'talent acquisition'],
  sales: ['sales', 'business development', 'account manager'],
  marketing: ['marketing', 'content', 'seo'],
  finance: ['account', 'finance', 'audit', 'tax'],
  support: ['customer', 'support'],
  operations: ['operations', 'supply chain', 'logistics'],
  education: ['teacher', 'tutor', 'faculty'],
  healthcare: ['nurse', 'medical', 'pharmac', 'clinical'],
  legal: ['legal', 'compliance'],
  hospitality: ['chef', 'hotel', 'store manager', 'retail'],
  mechanical: ['mechanical', 'civil', 'electrical', 'electronics', 'embedded'],
};

export function titleSearchTerms(roles: string[], familiesOf: (text: string) => string[]): string[] {
  const phrases = roles.map((r) => r.trim()).filter((r) => r.length > 2).slice(0, 6);
  const families = [...new Set(phrases.flatMap(familiesOf))].slice(0, 3);
  return [...new Set([...phrases, ...families.flatMap((f) => FAMILY_TITLE_TERMS[f] ?? [])])].slice(0, 16);
}
