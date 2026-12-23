/** Shared helpers that prepare a parsed resume (plus the matching profile) for scoring, tailoring and rendering. */
import type { CandidateProfileDto, ParsedResumeData } from '@applypilot/shared-types';
import { jobKeywords, stem } from '../ai/quality/jd-brief';
import { extractSkills, sameSkill } from '../ai/quality/skills';
import { tokenize } from '../ai/quality/fact-bank';

export const key = (s?: string | null): string => (s ?? '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\p{M}]/gu, '');

/** Bullets of a description; a one-line paragraph is split into its sentences so each fact can be handled alone. */
export function sourceBullets(description?: string | null): string[] {
  const lines = (description ?? '')
    .split(/\n+|\s*[•·▪●]\s+/)
    .map((l) => l.replace(/^[-*•·▪●–]\s*/, '').trim())
    .filter(Boolean);
  if (lines.length !== 1) return lines;
  return lines[0]
    .split(/(?<=[a-z0-9%)][.!?])\s+(?=[A-Z])/)
    .map((l) => l.trim())
    .filter(Boolean);
}

const stemCache = new Map<string, Set<string>>();
/** Word stems of a line. The same lines are compared many times in one request, so a few are remembered. */
function stemsOf(line: string): Set<string> {
  let s = stemCache.get(line);
  if (!s) {
    if (stemCache.size > 500) stemCache.clear();
    s = new Set(tokenize(line).map(stem));
    stemCache.set(line, s);
  }
  return s;
}

/** Token overlap (0..1) of two short texts; used for duplicate detection. */
export function similarity(a: string, b: string): number {
  const x = stemsOf(a);
  const y = stemsOf(b);
  if (!x.size || !y.size) return key(a) === key(b) ? 1 : 0;
  let hit = 0;
  for (const t of x) if (y.has(t)) hit += 1;
  return hit / Math.min(x.size, y.size);
}

/** Older parses stored the first lines of the page (name, phone, links) as the "summary". That is not a summary. */
function realSummary(data: Partial<ParsedResumeData>): string | undefined {
  const s = data.summary?.trim();
  if (!s) return undefined;
  if (/@[a-z0-9-]+\.[a-z]{2,}|https?:\/\/|(?:\+?\d[\d\s().-]{8,}\d)/i.test(s)) return undefined;
  if (data.fullName && data.fullName.length > 3 && s.toLowerCase().startsWith(data.fullName.toLowerCase())) return undefined;
  return s;
}

/** Fills missing arrays, drops exact duplicate skills / list lines and a junk summary. Never removes a job or project. */
export function normalizeResumeData(data: Partial<ParsedResumeData>): ParsedResumeData {
  const uniq = (list: string[] | undefined) => {
    const seen = new Set<string>();
    return (list ?? []).filter((s) => {
      const k = typeof s === 'string' ? s.trim().toLowerCase() : '';
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  return {
    ...data,
    summary: realSummary(data),
    skills: uniq(data.skills),
    experiences: data.experiences ?? [],
    educations: data.educations ?? [],
    ...(data.certifications ? { certifications: uniq(data.certifications) } : {}),
    ...(data.achievements ? { achievements: uniq(data.achievements) } : {}),
  };
}

/** Only the career facts of a profile. Salary, notice period, birthday, EEO, address and form answers never leave this file. */
export function careerProfile(profile?: Partial<CandidateProfileDto> | null): Partial<CandidateProfileDto> | null {
  if (!profile) return null;
  return {
    fullName: profile.fullName,
    currentDesignation: profile.currentDesignation,
    experienceYears: profile.experienceYears,
    skills: profile.skills,
    experiences: profile.experiences,
    projects: profile.projects,
    educations: profile.educations,
    achievements: profile.achievements,
    certifications: profile.certifications,
  } as Partial<CandidateProfileDto>;
}

export interface EnrichedResume {
  data: ParsedResumeData;
  addedSkills: string[];
  addedProjects: string[];
  /** Profile bullets for a job / project that is already on the resume, by entry index. Real facts the rewrite may use. */
  extraExperience: Record<number, string[]>;
  extraProject: Record<number, string[]>;
}

const MAX_EXTRA_PROJECTS = 2;

/**
 * Adds what the user told us in the profile but left off the resume, when this job needs it: JD skills, relevant
 * projects, and more detail for jobs already listed. A whole employer is never added on its own: leaving a job off a
 * resume can be deliberate.
 */
export function enrichFromProfile(resume: ParsedResumeData, profile: Partial<CandidateProfileDto> | null, jobText: string): EnrichedResume {
  const none: EnrichedResume = { data: resume, addedSkills: [], addedProjects: [], extraExperience: {}, extraProject: {} };
  if (!profile) return none;
  const kw = jobKeywords(jobText);

  const have = [...resume.skills, ...(resume.projects ?? []).flatMap((p) => p.technologies ?? [])];
  const addedSkills = (profile.skills ?? [])
    .map((s) => s.name?.trim())
    .filter((s): s is string => Boolean(s))
    .filter((s) => !have.some((h) => sameSkill(h, s)) && kw.all.some((k) => sameSkill(k, s)));

  const extrasFor = (own: string | null | undefined, theirs: string | null | undefined): string[] => {
    const mine = sourceBullets(own);
    return sourceBullets(theirs)
      .filter((b) => b.length >= 12 && !mine.some((m) => similarity(m, b) >= 0.6))
      .slice(0, 4);
  };
  const extraExperience: Record<number, string[]> = {};
  resume.experiences.forEach((e, i) => {
    const hit = (profile.experiences ?? []).find((p) => key(p.company) === key(e.company) && key(p.designation) === key(e.designation));
    const extra = hit ? extrasFor(e.description, hit.description) : [];
    if (extra.length) extraExperience[i] = extra;
  });
  const extraProject: Record<number, string[]> = {};
  (resume.projects ?? []).forEach((e, i) => {
    const hit = (profile.projects ?? []).find((p) => key(p.title) === key(e.title));
    const extra = hit ? extrasFor(e.description, hit.description) : [];
    if (extra.length) extraProject[i] = extra;
  });

  const jobTokens = new Set(tokenize(jobText).map(stem));
  const known = (resume.projects ?? []).map((p) => key(p.title));
  const candidates = (profile.projects ?? [])
    .filter((p) => p.title && p.description && !known.some((k) => k === key(p.title) || (k.length > 5 && (k.includes(key(p.title)) || key(p.title).includes(k)))))
    .map((p, i) => {
      const skills = [...(p.technologies ?? []), ...extractSkills(`${p.title} ${p.description ?? ''}`)];
      const skillHits = kw.all.filter((k) => skills.some((s) => sameSkill(s, k))).length;
      const words = new Set(tokenize(`${p.title} ${p.description ?? ''}`).map(stem));
      const wordHits = [...words].filter((w) => jobTokens.has(w)).length;
      return { p, i, r: skillHits * 3 + wordHits };
    })
    .filter((x) => x.r >= 3)
    .sort((a, b) => b.r - a.r || a.i - b.i)
    .slice(0, resume.projects?.length ? MAX_EXTRA_PROJECTS : MAX_EXTRA_PROJECTS + 1)
    .map((x) => x.p);

  return {
    data: {
      ...resume,
      skills: [...resume.skills, ...addedSkills],
      educations: resume.educations.length ? resume.educations : profile.educations ?? [],
      projects: candidates.length ? [...(resume.projects ?? []), ...candidates.map((p) => ({ title: p.title, description: p.description, technologies: p.technologies ?? [] }))] : resume.projects,
    },
    addedSkills,
    addedProjects: candidates.map((p) => p.title),
    extraExperience,
    extraProject,
  };
}
