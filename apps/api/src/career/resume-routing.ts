import { extractJdKeywords, sameSkill } from '../ai/quality/skills';
import { roleFamiliesOf } from '../matching/scoring';

export interface RoutableResume {
  id: string;
  fileName: string;
  kind: string;
  isDefault: boolean;
  jobId?: string | null;
  skills: string[];
  designation?: string | null;
}

export interface ResumeChoice {
  resumeId: string | null;
  reason: string;
  score: number;
  alternatives: Array<{ resumeId: string; score: number }>;
}

/** Picks the resume that best fits a job: a resume already tailored for it, else the one with the closest skills and role. */
export function pickBestResume(resumes: RoutableResume[], job: { id: string; title: string; description: string }): ResumeChoice {
  if (!resumes.length) return { resumeId: null, reason: 'No resume uploaded yet', score: 0, alternatives: [] };
  const tailored = resumes.find((r) => r.kind === 'TAILORED' && r.jobId === job.id);
  const kw = extractJdKeywords(`${job.title}\n${job.description}`);
  const jobFamilies = new Set(roleFamiliesOf(job.title));

  const scored = resumes
    .filter((r) => r.kind !== 'TAILORED' || r.jobId === job.id)
    .map((r) => {
      const must = kw.mustHave.filter((s) => r.skills.some((rs) => sameSkill(rs, s))).length;
      const nice = kw.niceToHave.filter((s) => r.skills.some((rs) => sameSkill(rs, s))).length;
      const total = kw.mustHave.length * 3 + kw.niceToHave.length;
      let score = total ? ((must * 3 + nice) / total) * 100 : 50;
      const families = roleFamiliesOf(`${r.designation ?? ''} ${r.fileName}`);
      if (families.some((f) => jobFamilies.has(f))) score += 12;
      if (r.isDefault) score += 2;
      return { r, score: Math.min(100, Math.round(score)) };
    })
    .sort((a, b) => b.score - a.score);

  if (tailored) {
    return {
      resumeId: tailored.id,
      reason: 'Resume already tailored for this job',
      score: scored.find((s) => s.r.id === tailored.id)?.score ?? 100,
      alternatives: scored.filter((s) => s.r.id !== tailored.id).slice(0, 2).map((s) => ({ resumeId: s.r.id, score: s.score })),
    };
  }
  const best = scored[0];
  return {
    resumeId: best.r.id,
    reason: best.r.isDefault && scored.length === 1 ? 'Your default resume' : `Closest skills to this job (${best.score}% overlap)`,
    score: best.score,
    alternatives: scored.slice(1, 3).map((s) => ({ resumeId: s.r.id, score: s.score })),
  };
}
